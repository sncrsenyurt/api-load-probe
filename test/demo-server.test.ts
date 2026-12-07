import type { Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDemo } from "../demo/server.mjs";

let server: Server;
let base = "";

beforeAll(async () => {
  server = createDemo();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("no port");
  base = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
});

async function timed(run: () => Promise<Response>): Promise<{ status: number; ms: number }> {
  const start = performance.now();
  const res = await run();
  await res.arrayBuffer();
  return { status: res.status, ms: performance.now() - start };
}

describe("demo server", () => {
  it("answers /health quickly", async () => {
    const hit = await timed(() => fetch(`${base}/health`));
    expect(hit.status).toBe(200);
    expect(hit.ms).toBeLessThan(50);
  });

  it("makes /search slower as more requests pile up", async () => {
    const single = await timed(() => fetch(`${base}/search?q=boots`));
    const group = await Promise.all(
      Array.from({ length: 6 }, () => timed(() => fetch(`${base}/search?q=boots`))),
    );
    const slowest = Math.max(...group.map((hit) => hit.ms));
    expect(single.status).toBe(200);
    expect(group.every((hit) => hit.status === 200)).toBe(true);
    expect(slowest).toBeGreaterThan(single.ms + 50);
  });

  it("returns 5xx from /checkout once too many requests are in flight", async () => {
    const quiet = await timed(() => fetch(`${base}/checkout`, { method: "POST", body: '{"sku":"mug"}' }));
    expect(quiet.status).toBe(200);

    const holds = Array.from({ length: 6 }, () => fetch(`${base}/search?q=boots`));
    await new Promise((resolve) => setTimeout(resolve, 20));
    const busy = await timed(() => fetch(`${base}/checkout`, { method: "POST", body: '{"sku":"mug"}' }));
    expect(busy.status).toBe(503);
    await Promise.all(holds);
  });
});
