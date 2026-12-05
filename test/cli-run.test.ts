import { createServer } from "node:http";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { run } from "../src/main.js";

const spec = `
openapi: 3.0.3
info:
  title: Fixture
  version: "1"
paths:
  /pets/{id}:
    get:
      operationId: getPet
      parameters:
        - name: id
          in: path
          required: true
          schema:
            type: string
            example: pet-7
`;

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

async function listen() {
  const seen: { method: string; url: string; authorization?: string }[] = [];
  const server = createServer((req, res) => {
    seen.push({ method: req.method ?? "", url: req.url ?? "", authorization: req.headers.authorization });
    res.statusCode = 200;
    res.end("ok");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("no port");
  return {
    url: `http://127.0.0.1:${address.port}`,
    seen,
    close: () => new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve()))),
  };
}

async function writeSpec(text: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "probe-"));
  const path = join(dir, "openapi.yaml");
  await writeFile(path, text);
  return path;
}

describe("run", () => {
  it("drives a short stage and keeps the header out of the summary", async () => {
    const fixture = await listen();
    const path = await writeSpec(spec);
    capture();
    try {
      const code = await run([
        path,
        "--base-url",
        fixture.url,
        "--concurrency",
        "2",
        "--duration",
        "180ms",
        "--header",
        "Authorization: Bearer s3cret-token",
      ]);
      const text = logs.join("\n");
      expect(code).toBe(0);
      expect(text).toContain("requests");
      expect(text).toContain("p95");
      expect(text).toContain("getPet");
      expect(text).not.toContain("s3cret-token");
      expect(text).not.toContain("Bearer");
      expect(fixture.seen.length).toBeGreaterThan(1);
      expect(fixture.seen.every((hit) => hit.url.startsWith("/pets/pet-7"))).toBe(true);
      expect(fixture.seen.every((hit) => hit.authorization === "Bearer s3cret-token")).toBe(true);
      expect(errors).toEqual([]);
    } finally {
      await fixture.close();
    }
  });

  it("refuses to send without a base url", async () => {
    const path = await writeSpec(`
openapi: 3.0.3
info: { title: Lone, version: "1" }
paths:
  /ping:
    get:
      operationId: ping
      responses:
        "200":
          description: ok
`);
    capture();
    const code = await run([path, "--concurrency", "1", "--duration", "50ms"]);
    expect(code).toBe(1);
    expect(errors.join("\n")).toContain("need a base url");
    expect(logs.join("\n")).not.toContain("sent ");
  });

  it("writes a json record of the run", async () => {
    const fixture = await listen();
    const path = await writeSpec(spec);
    const dir = await mkdtemp(join(tmpdir(), "probe-json-"));
    const jsonPath = join(dir, "run.json");
    capture();
    try {
      const code = await run([
        path,
        "--base-url",
        fixture.url,
        "--concurrency",
        "1",
        "--duration",
        "80ms",
        "--threshold",
        "p95<10000ms",
        "--json",
        jsonPath,
      ]);
      expect(code).toBe(0);
      const record = JSON.parse(await readFile(jsonPath, "utf8")) as {
        title: string;
        plan: { mode: string; stages: unknown[] };
        operations: { operationId: string }[];
        timeline: { t: number; requests: number }[];
        thresholds: { pass: boolean }[];
        startedAt: string;
        finishedAt: string;
      };
      expect(record.title).toBe("Fixture");
      expect(record.plan.mode).toBe("concurrency");
      expect(record.plan.stages).toHaveLength(1);
      expect(record.operations[0]?.operationId).toBe("getPet");
      expect(record.timeline.length).toBeGreaterThan(0);
      expect(record.timeline[0]?.requests).toBeGreaterThan(0);
      expect(record.thresholds[0]?.pass).toBe(true);
      expect(record.startedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
      expect(record.finishedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
      expect(JSON.stringify(record)).not.toContain("Bearer");
    } finally {
      await fixture.close();
    }
  });

  it("writes an html report without remote assets", async () => {
    const fixture = await listen();
    const path = await writeSpec(spec.replace("title: Fixture", 'title: "Pets <&>"'));
    const dir = await mkdtemp(join(tmpdir(), "probe-html-"));
    const htmlPath = join(dir, "report.html");
    capture();
    try {
      const code = await run([
        path,
        "--base-url",
        fixture.url,
        "--concurrency",
        "1",
        "--duration",
        "60ms",
        "--html",
        htmlPath,
      ]);
      expect(code).toBe(0);
      const html = await readFile(htmlPath, "utf8");
      expect(html).toContain("<svg");
      expect(html).toContain("Pets &lt;&amp;&gt;");
      expect(html).not.toMatch(/<script\b/i);
      expect(html).not.toMatch(/<link\b/i);
      expect(html).not.toMatch(/\s(?:src|href)\s*=\s*["']https?:/i);
    } finally {
      await fixture.close();
    }
  });

  it("exits 0 when every threshold holds", async () => {
    const fixture = await listen();
    const path = await writeSpec(spec);
    capture();
    try {
      const code = await run([
        path,
        "--base-url",
        fixture.url,
        "--concurrency",
        "1",
        "--duration",
        "80ms",
        "--threshold",
        "p95<10000ms,errors<50%",
      ]);
      const text = logs.join("\n");
      expect(code).toBe(0);
      expect(text).toContain("ok  p95 < 10000ms");
      expect(text).toContain("ok  errors < 50%");
      expect(text).not.toContain("fail  ");
    } finally {
      await fixture.close();
    }
  });

  it("exits 2 when a threshold breaks", async () => {
    const fixture = await listen();
    const path = await writeSpec(spec);
    capture();
    try {
      const code = await run([
        path,
        "--base-url",
        fixture.url,
        "--concurrency",
        "1",
        "--duration",
        "80ms",
        "--threshold",
        "p95<0ms",
      ]);
      expect(code).toBe(2);
      expect(logs.join("\n")).toContain("fail  p95 < 0ms");
      expect(errors).toEqual([]);
    } finally {
      await fixture.close();
    }
  });

  it("exits 1 when the base url accepts nothing", async () => {
    const path = await writeSpec(spec);
    capture();
    const code = await run([
      path,
      "--base-url",
      "http://user:s3cret-token@127.0.0.1:1",
      "--concurrency",
      "1",
      "--duration",
      "40ms",
      "--threshold",
      "errors<100%",
    ]);
    const text = `${logs.join("\n")}\n${errors.join("\n")}`;
    expect(code).toBe(1);
    expect(errors.join("\n")).toContain("base url unreachable");
    expect(text).not.toContain("s3cret-token");
    expect(logs.join("\n")).not.toContain("fail  ");
  });

  it("applies only and skip before a dry run or a real run", async () => {
    const both = `
openapi: 3.0.3
info: { title: Fixture, version: "1" }
paths:
  /pets:
    get:
      operationId: listPets
      responses:
        "200":
          description: ok
    post:
      operationId: createPet
      responses:
        "201":
          description: created
  /pets/{id}:
    get:
      operationId: getPet
      parameters:
        - name: id
          in: path
          required: true
          schema: { type: string, example: pet-7 }
      responses:
        "200":
          description: ok
`;
    const path = await writeSpec(both);
    capture();
    const dry = await run([path, "--ramp", "1:1s", "--dry-run", "--only", "getPet,GET /pets"]);
    const dryText = logs.join("\n");
    expect(dry).toBe(0);
    expect(dryText).toContain("listPets");
    expect(dryText).toContain("getPet");
    expect(dryText).not.toContain("createPet");

    logs.length = 0;
    errors.length = 0;
    const missing = await run([path, "--ramp", "1:1s", "--dry-run", "--only", "nope"]);
    expect(missing).toBe(1);
    expect(errors.join("\n")).toContain("nothing matches nope");

    const fixture = await listen();
    logs.length = 0;
    errors.length = 0;
    try {
      const code = await run([
        path,
        "--base-url",
        fixture.url,
        "--concurrency",
        "1",
        "--duration",
        "80ms",
        "--skip",
        "createPet,getPet",
      ]);
      expect(code).toBe(0);
      expect(fixture.seen.length).toBeGreaterThan(0);
      expect(fixture.seen.every((hit) => hit.method === "GET" && hit.url === "/pets")).toBe(true);
    } finally {
      await fixture.close();
    }
  });
});
