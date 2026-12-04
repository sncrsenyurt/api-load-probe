import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { formatDryRun } from "../src/dry-run.js";
import type { LoadPlan } from "../src/load-plan.js";
import { run } from "../src/main.js";
import type { SpecSheet } from "../src/openapi-read.js";

const plan: LoadPlan = {
  mode: "concurrency",
  stages: [
    { target: 10, ms: 30_000 },
    { target: 50, ms: 60_000 },
  ],
  totalMs: 90_000,
  thresholds: [
    { metric: "p95", cmp: "<", ms: 300 },
    { metric: "errors", cmp: "<", pct: 1 },
  ],
};

const spec: SpecSheet = {
  title: "Pets",
  version: "1.2.0",
  servers: ["https://pets.example/v1"],
  operations: [
    { method: "GET", path: "/pets", operationId: "listPets" },
    { method: "DELETE", path: "/pets/{id}" },
  ],
};

const logs: string[] = [];
const errors: string[] = [];

afterEach(() => {
  vi.restoreAllMocks();
  logs.length = 0;
  errors.length = 0;
});

function capture() {
  vi.spyOn(console, "log").mockImplementation((msg) => {
    logs.push(String(msg));
  });
  vi.spyOn(console, "error").mockImplementation((msg) => {
    errors.push(String(msg));
  });
}

describe("formatDryRun", () => {
  it("summarises the plan and leaves secrets out", () => {
    const text = formatDryRun({
      specLocation: "https://user:s3cret-token@example.test/openapi.yaml?token=s3cret-token",
      spec,
      plan,
      baseUrl: "https://user:s3cret-token@pets.example/v1",
      headerCount: 2,
      out: "report.json",
    });

    expect(text).toContain("dry run, no requests sent");
    expect(text).toContain("spec: https://example.test/openapi.yaml");
    expect(text).toContain("Pets 1.2.0");
    expect(text).toContain("base url: https://pets.example/v1");
    expect(text).toContain("load: concurrency, 90s");
    expect(text).toContain("  10 for 30s");
    expect(text).toContain("  50 for 1m");
    expect(text).toContain("  GET /pets  listPets");
    expect(text).toContain("  DELETE /pets/{id}");
    expect(text).toContain("  p95 < 300ms");
    expect(text).toContain("  errors < 1%");
    expect(text).toContain("headers: 2");
    expect(text).toContain("out: report.json");
    expect(text).not.toContain("s3cret-token");
    expect(text).not.toContain("Bearer");
  });

  it("prints a per-operation threshold with its id", () => {
    const text = formatDryRun({
      specLocation: "openapi.yaml",
      spec,
      plan: {
        ...plan,
        thresholds: [{ operationId: "getUser", metric: "p95", cmp: "<", ms: 200 }],
      },
      headerCount: 0,
    });
    expect(text).toContain("getUser p95 < 200ms");
  });
});

describe("run", () => {
  it("loads a local spec and prints the dry run", async () => {
    const dir = await mkdtemp(join(tmpdir(), "probe-"));
    const path = join(dir, "openapi.yaml");
    await writeFile(
      path,
      `
openapi: 3.0.3
info:
  title: Pets
  version: "1"
servers:
  - url: https://pets.example/v1
paths:
  /pets:
    get:
      operationId: listPets
      responses:
        "200":
          description: ok
`,
    );

    capture();
    const code = await run([
      path,
      "--base-url",
      "http://127.0.0.1:3000",
      "--ramp",
      "5:10s,10:20s",
      "--threshold",
      "p95<300ms,errors<1%",
      "--header",
      "Authorization: Bearer s3cret-token",
      "--op",
      "listPets",
      "--out",
      "report.json",
      "--dry-run",
    ]);

    const text = logs.join("\n");
    expect(code).toBe(0);
    expect(text).toContain("dry run, no requests sent");
    expect(text).toContain("base url: http://127.0.0.1:3000");
    expect(text).toContain("GET /pets  listPets");
    expect(text).not.toContain("https://pets.example/v1");
    expect(text).toContain("headers: 1");
    expect(text).toContain("5 for 10s");
    expect(text).not.toContain("s3cret-token");
    expect(text).not.toContain("Bearer");
    expect(errors).toEqual([]);
  });

  it("prints usage for --help and returns 0", async () => {
    capture();
    expect(await run(["--help"])).toBe(0);
    expect(logs.join("\n")).toContain("usage: api-load-probe");
  });

  it("returns 1 for a bad flag or a missing spec", async () => {
    capture();
    expect(await run(["spec.yaml", "--nope"])).toBe(1);
    expect(errors.join("\n")).toContain("unknown flag");

    logs.length = 0;
    errors.length = 0;
    expect(await run(["/tmp/api-load-probe-no-spec.yaml", "--ramp", "1:1s"])).toBe(1);
    expect(errors.join("\n")).toContain("spec not found");
    expect(logs.join("\n")).not.toContain("dry run");
  });
});
