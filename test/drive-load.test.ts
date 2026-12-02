import { createServer } from "node:http";
import { describe, expect, it } from "vitest";
import { driveLoad, summarize } from "../src/drive-load.js";
import { fillRequest } from "../src/fill-request.js";
import type { LoadPlan } from "../src/load-plan.js";
import { parseOpenApi } from "../src/openapi-read.js";

const spec = `
openapi: 3.0.3
info:
  title: Fixture
  version: "1"
paths:
  /pets/{id}:
    parameters:
      - name: id
        in: path
        required: true
        schema:
          type: string
          example: pet-7
      - name: verbose
        in: query
        schema:
          type: boolean
          default: true
    get:
      operationId: getPet
    post:
      operationId: createPet
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              properties:
                name:
                  type: string
                  example: fido
                status:
                  type: string
                  enum: [ready, gone]
`;

function shortPlan(): LoadPlan {
  return {
    mode: "concurrency",
    stages: [
      { target: 1, ms: 80 },
      { target: 2, ms: 120 },
    ],
    totalMs: 200,
    thresholds: [],
  };
}

async function listen() {
  const seen: { method: string; url: string; body: string; authorization?: string }[] = [];
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    seen.push({
      method: req.method ?? "",
      url: req.url ?? "",
      body: Buffer.concat(chunks).toString("utf8"),
      authorization: req.headers.authorization,
    });
    res.statusCode = req.method === "POST" ? 201 : 200;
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

describe("driveLoad", () => {
  it("sends filled calls through both stages", async () => {
    const fixture = await listen();
    const calls = parseOpenApi(spec).operations.map(fillRequest);
    try {
      const samples = await driveLoad({
        baseURL: `${fixture.url}/v1`,
        calls,
        plan: shortPlan(),
        headers: { Authorization: "Bearer s3cret-token" },
      });
      const text = summarize(samples, 2);

      expect(samples.length).toBe(fixture.seen.length);
      expect(samples.length).toBeGreaterThan(1);
      expect(samples.some((sample) => sample.stage === 0)).toBe(true);
      expect(samples.some((sample) => sample.stage === 1)).toBe(true);
      expect(samples.every((sample) => sample.durationMs >= 0 && sample.startMs > 0)).toBe(true);
      expect(new Set(samples.map((sample) => sample.status))).toEqual(new Set([200, 201]));

      expect(fixture.seen.some((hit) => hit.method === "GET" && hit.url.startsWith("/v1/pets/pet-7?verbose=true"))).toBe(
        true,
      );
      const post = fixture.seen.find((hit) => hit.method === "POST");
      expect(post?.url.startsWith("/v1/pets/pet-7")).toBe(true);
      expect(JSON.parse(post?.body ?? "{}")).toEqual({ name: "fido", status: "ready" });
      expect(fixture.seen.every((hit) => hit.authorization === "Bearer s3cret-token")).toBe(true);

      expect(text).toMatch(/sent \d+ across 2 stages/);
      expect(text).toContain("getPet");
      expect(text).toContain("createPet");
      expect(text).not.toContain("s3cret-token");
      expect(text).not.toContain("fido");
    } finally {
      await fixture.close();
    }
  });

  it("records a network error without the url or header", async () => {
    const calls = parseOpenApi(spec).operations.slice(0, 1).map(fillRequest);
    const samples = await driveLoad({
      baseURL: "http://user:s3cret-token@127.0.0.1:1",
      calls,
      plan: {
        mode: "concurrency",
        stages: [{ target: 1, ms: 40 }],
        totalMs: 40,
        thresholds: [],
      },
      headers: { Authorization: "Bearer s3cret-token" },
      timeoutMs: 1_000,
    });
    expect(samples.length).toBeGreaterThan(0);
    for (const sample of samples) {
      expect(sample.operationId).toBe("getPet");
      expect(sample.stage).toBe(0);
      expect(sample.status).toBeUndefined();
      expect(sample.error).toBeTruthy();
      expect(JSON.stringify(sample)).not.toContain("s3cret-token");
      expect(JSON.stringify(sample)).not.toContain("Bearer");
    }
  });
});
