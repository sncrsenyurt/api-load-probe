import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { compareCli } from "../src/compare-cli.js";
import { run } from "../src/main.js";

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

function record(p95: number, errorPct: number, operations: { operationId: string; p95?: number; errorPct: number }[] = []) {
  return {
    title: "Pets",
    baseUrl: "http://user:s3cret-token@127.0.0.1:9/v1",
    overall: { requests: 4, windowMs: 1000, rps: 4, errorPct, p50: p95, p95, p99: p95 },
    operations: operations.map((op) => ({
      operationId: op.operationId,
      requests: 1,
      windowMs: 1000,
      rps: 1,
      errorPct: op.errorPct,
      p95: op.p95,
    })),
  };
}

async function writePair(older: unknown, newer: unknown): Promise<{ oldPath: string; newPath: string }> {
  const dir = await mkdtemp(join(tmpdir(), "probe-compare-"));
  const oldPath = join(dir, "old.json");
  const newPath = join(dir, "new.json");
  await writeFile(oldPath, JSON.stringify(older));
  await writeFile(newPath, JSON.stringify(newer));
  return { oldPath, newPath };
}

describe("compareCli", () => {
  it("exits 0 when the new run stays inside the default tolerance", async () => {
    const paths = await writePair(
      record(100, 1, [{ operationId: "getPet", p95: 40, errorPct: 0 }]),
      record(109, 1.4, [{ operationId: "getPet", p95: 44, errorPct: 0 }]),
    );
    capture();
    const code = await compareCli([paths.oldPath, paths.newPath]);
    const text = logs.join("\n");
    expect(code).toBe(0);
    expect(text).toContain("ok");
    expect(text).toContain("getPet");
    expect(text).not.toContain("regression");
    expect(text).not.toContain("s3cret-token");
    expect(errors).toEqual([]);
  });

  it("exits 2 when latency or the error rate regresses", async () => {
    const paths = await writePair(record(100, 1), record(130, 1));
    capture();
    const code = await run(["compare", paths.oldPath, paths.newPath, "--latency-tolerance", "10%"]);
    expect(code).toBe(2);
    expect(logs.join("\n")).toContain("regression");
    expect(errors).toEqual([]);
  });

  it("honors a custom error tolerance", async () => {
    const paths = await writePair(record(100, 1), record(100, 1.4));
    capture();
    const loose = await compareCli([paths.oldPath, paths.newPath, "--error-tolerance", "0.5"]);
    expect(loose).toBe(0);
    const tight = await compareCli([paths.oldPath, paths.newPath, "--error-tolerance=0.2"]);
    expect(tight).toBe(2);
  });

  it("exits 1 for a missing file, bad json, or the wrong shape", async () => {
    capture();
    const missing = await compareCli(["/tmp/api-load-probe-missing-old.json", "/tmp/api-load-probe-missing-new.json"]);
    expect(missing).toBe(1);
    expect(errors.join("\n")).toContain("could not read");

    const dir = await mkdtemp(join(tmpdir(), "probe-compare-"));
    const bad = join(dir, "bad.json");
    const wrong = join(dir, "wrong.json");
    const ok = join(dir, "ok.json");
    await writeFile(bad, "{");
    await writeFile(wrong, JSON.stringify({ title: "nope" }));
    await writeFile(ok, JSON.stringify(record(10, 0)));

    errors.length = 0;
    expect(await compareCli([bad, ok])).toBe(1);
    expect(errors.join("\n")).toContain("not json");

    errors.length = 0;
    expect(await compareCli([wrong, ok])).toBe(1);
    expect(errors.join("\n")).toContain("not a run record");
    expect(errors.join("\n")).not.toContain("s3cret-token");

    errors.length = 0;
    expect(await compareCli([ok, ok, "--latency-tolerance", "fast"])).toBe(1);
    expect(errors.join("\n")).toContain("bad latency tolerance");

    errors.length = 0;
    logs.length = 0;
    expect(await run(["compare"])).toBe(1);
    expect(errors.join("\n")).toContain("need two json records");
    expect(logs.join("\n")).not.toContain("regression");
  });

  it("prints compare usage for --help", async () => {
    capture();
    expect(await run(["compare", "--help"])).toBe(0);
    expect(logs.join("\n")).toContain("compare <old.json> <new.json>");
    expect(logs.join("\n")).toContain("--latency-tolerance");
  });
});
