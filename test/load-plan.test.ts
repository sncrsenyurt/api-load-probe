import { describe, expect, it } from "vitest";
import { buildPlan } from "../src/load-plan.js";

describe("buildPlan", () => {
  it("turns 10:30s,50:60s into concurrency stages", () => {
    const plan = buildPlan({
      ramp: "10:30s, 50:60s",
      thresholds: ["p95<300ms,errors<1%"],
    });

    expect(plan.mode).toBe("concurrency");
    expect(plan.stages).toEqual([
      { target: 10, ms: 30_000 },
      { target: 50, ms: 60_000 },
    ]);
    expect(plan.totalMs).toBe(90_000);
    expect(plan.thresholds).toEqual([
      { metric: "p95", cmp: "<", ms: 300 },
      { metric: "errors", cmp: "<", pct: 1 },
    ]);
  });

  it("builds a flat rate or a flat concurrency hold", () => {
    expect(buildPlan({ rate: 15, duration: "2m" })).toMatchObject({
      mode: "rate",
      stages: [{ target: 15, ms: 120_000 }],
      totalMs: 120_000,
      thresholds: [],
    });

    expect(buildPlan({ concurrency: 8, duration: "500MS" })).toMatchObject({
      mode: "concurrency",
      stages: [{ target: 8, ms: 500 }],
      totalMs: 500,
    });

    expect(buildPlan({ rate: 1, duration: "1h" }).totalMs).toBe(3_600_000);
    expect(buildPlan({ concurrency: 1, duration: "1.5s" }).stages[0]?.ms).toBe(1_500);
  });

  it("accepts a duration that matches the ramp and ignores a trailing comma", () => {
    const plan = buildPlan({ ramp: "10:30s,50:1m,", duration: "90s" });
    expect(plan.totalMs).toBe(90_000);
    expect(plan.stages[1]).toEqual({ target: 50, ms: 60_000 });
  });

  it("parses latency, error rate, and throughput", () => {
    const plan = buildPlan({
      concurrency: 4,
      duration: "1s",
      thresholds: ["p50<=1s, p99 > 250 ms", "errors<=0.5%", "throughput>=20rps", "rps>3"],
    });

    expect(plan.thresholds).toEqual([
      { metric: "p50", cmp: "<=", ms: 1000 },
      { metric: "p99", cmp: ">", ms: 250 },
      { metric: "errors", cmp: "<=", pct: 0.5 },
      { metric: "throughput", cmp: ">=", rps: 20 },
      { metric: "throughput", cmp: ">", rps: 3 },
    ]);
  });

  it("rejects mixed shapes", () => {
    expect(() => buildPlan({ rate: 1, concurrency: 2, duration: "1s" })).toThrow(/not both/);
    expect(() => buildPlan({ rate: 1, ramp: "1:1s" })).toThrow(/not both/);
    expect(() => buildPlan({ concurrency: 1, ramp: "1:1s" })).toThrow(/not both/);
    expect(() => buildPlan({})).toThrow(/need --rate, --concurrency, or --ramp/);
    expect(() => buildPlan({ rate: 1 })).toThrow(/--rate needs --duration/);
    expect(() => buildPlan({ concurrency: 2 })).toThrow(/--concurrency needs --duration/);
    expect(() => buildPlan({ ramp: "10:30s,50:60s", duration: "1m" })).toThrow(
      /does not match the ramp \(60000ms vs 90000ms\)/,
    );
  });

  it("rejects bad durations, stages, and counts", () => {
    expect(() => buildPlan({ rate: 1, duration: "30" })).toThrow(/bad duration: 30/);
    expect(() => buildPlan({ rate: 1, duration: "0s" })).toThrow(/bad duration/);
    expect(() => buildPlan({ rate: 1, duration: "0.5ms" })).toThrow(/bad duration/);
    expect(() => buildPlan({ ramp: "0:10s" })).toThrow(/bad ramp stage: 0:10s/);
    expect(() => buildPlan({ ramp: "," })).toThrow(/ramp is empty/);
    expect(() => buildPlan({ ramp: "10:30s,soon" })).toThrow(/bad ramp stage: soon/);
    expect(() => buildPlan({ ramp: "nope" })).toThrow(/bad ramp stage: nope/);
    expect(() => buildPlan({ rate: 1.5, duration: "1s" })).toThrow(/--rate needs a positive integer/);
    expect(() => buildPlan({ concurrency: 0, duration: "1s" })).toThrow(/positive integer/);
  });

  it("rejects thresholds with the wrong shape or unit", () => {
    const base = { concurrency: 1, duration: "1s" };
    expect(() => buildPlan({ ...base, thresholds: ["p95<fast"] })).toThrow(/bad threshold: p95<fast/);
    expect(() => buildPlan({ ...base, thresholds: ["p95<300"] })).toThrow(/p95 needs ms or s/);
    expect(() => buildPlan({ ...base, thresholds: ["p95<0.5ms"] })).toThrow(/whole number of ms/);
    expect(() => buildPlan({ ...base, thresholds: ["errors<1"] })).toThrow(/errors needs a percent/);
    expect(() => buildPlan({ ...base, thresholds: ["errors<101%"] })).toThrow(/above 100/);
    expect(() => buildPlan({ ...base, thresholds: ["throughput>1ms"] })).toThrow(/throughput needs rps/);
    expect(() => buildPlan({ ...base, thresholds: ["nope<1"] })).toThrow(/bad threshold/);
  });

  it("accepts an operation id in front of a check", () => {
    const plan = buildPlan({
      concurrency: 1,
      duration: "1s",
      thresholds: ["getUser:p95<200ms, listPets:errors<1%", "createPet:rps>=10"],
    });
    expect(plan.thresholds).toEqual([
      { operationId: "getUser", metric: "p95", cmp: "<", ms: 200 },
      { operationId: "listPets", metric: "errors", cmp: "<", pct: 1 },
      { operationId: "createPet", metric: "throughput", cmp: ">=", rps: 10 },
    ]);
  });

  it("rejects a per-operation check with a space or no metric", () => {
    const base = { concurrency: 1, duration: "1s" };
    expect(() => buildPlan({ ...base, thresholds: ["GET /pets:p95<10ms"] })).toThrow(/bad threshold/);
    expect(() => buildPlan({ ...base, thresholds: ["getUser:nope<1"] })).toThrow(/bad threshold/);
    expect(() => buildPlan({ ...base, thresholds: ["getUser:"] })).toThrow(/bad threshold/);
  });

  it("lets errors sit at 0% and throughput omit the unit", () => {
    const plan = buildPlan({
      rate: 2,
      duration: "10s",
      thresholds: ["errors<0%", "throughput>20", "P95<1.5S"],
    });
    expect(plan.thresholds).toEqual([
      { metric: "errors", cmp: "<", pct: 0 },
      { metric: "throughput", cmp: ">", rps: 20 },
      { metric: "p95", cmp: "<", ms: 1500 },
    ]);
  });
});
