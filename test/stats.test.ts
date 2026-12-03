import { describe, expect, it } from "vitest";
import type { Sample } from "../src/drive-load.js";
import { nearestRank, tally, type ClassName } from "../src/stats.js";

function sample(overrides: Partial<Sample> = {}): Sample {
  return {
    operationId: "getPet",
    stage: 0,
    startMs: 1_000,
    durationMs: 10,
    status: 200,
    ...overrides,
  };
}

describe("nearestRank", () => {
  it("has nothing to rank when the list is empty", () => {
    expect(nearestRank([], 50)).toBeUndefined();
    expect(nearestRank([], 95)).toBeUndefined();
    expect(nearestRank([], 99)).toBeUndefined();
  });

  it("returns the only value for every percentile", () => {
    expect(nearestRank([42], 50)).toBe(42);
    expect(nearestRank([42], 95)).toBe(42);
    expect(nearestRank([42], 99)).toBe(42);
  });

  it("stays on the value when every sample ties", () => {
    const tied = [5, 5, 5, 5];
    expect(nearestRank(tied, 50)).toBe(5);
    expect(nearestRank(tied, 95)).toBe(5);
    expect(nearestRank(tied, 99)).toBe(5);
  });

  it("sorts a copy before it ranks", () => {
    const values = [15, 50, 20, 40, 35];
    expect(nearestRank(values, 30)).toBe(20);
    expect(nearestRank(values, 50)).toBe(35);
    expect(nearestRank(values, 95)).toBe(50);
    expect(nearestRank(values, 99)).toBe(50);
    expect(values).toEqual([15, 50, 20, 40, 35]);
  });

  it("picks ceil(p/100 * n) on 1..20", () => {
    const values = [20, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19];
    expect(nearestRank(values, 50)).toBe(10);
    expect(nearestRank(values, 95)).toBe(19);
    expect(nearestRank(values, 99)).toBe(20);
    expect(values[0]).toBe(20);
  });
});

describe("tally", () => {
  it("is zeroed when nothing was sent", () => {
    const stats = tally([]);
    expect(stats.requests).toBe(0);
    expect(stats.windowMs).toBe(0);
    expect(stats.rps).toBe(0);
    expect(stats.errorPct).toBe(0);
    expect(stats.latency).toBeUndefined();
    expect(stats.operations).toEqual([]);
    expect(stats.stages).toEqual([]);
    for (const name of ["2xx", "3xx", "4xx", "5xx", "network", "timeout"] as ClassName[]) {
      expect(stats.classes[name]).toEqual({ count: 0, pct: 0 });
    }
  });

  it("ranks unsorted durations and keeps the slowest as max", () => {
    const durations = [20, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19];
    const stats = tally(durations.map((durationMs, index) => sample({ durationMs, startMs: index })));
    expect(stats.latency).toEqual({ p50: 10, p95: 19, p99: 20, max: 20 });
    expect(stats.requests).toBe(20);
    expect(stats.errorPct).toBe(0);
    expect(stats.classes["2xx"]).toEqual({ count: 20, pct: 100 });
  });

  it("counts status classes and treats only 4xx, 5xx, network, and timeouts as errors", () => {
    const stats = tally([
      sample({ status: 200, durationMs: 5 }),
      sample({ status: 204, durationMs: 5 }),
      sample({ status: 302, durationMs: 5 }),
      sample({ status: 404, durationMs: 5 }),
      sample({ status: 503, durationMs: 5 }),
      sample({ status: undefined, error: "connect ECONNREFUSED 127.0.0.1:9", durationMs: 5 }),
      sample({ status: undefined, error: "Timeout 10000ms exceeded", durationMs: 5 }),
      sample({ status: 100, durationMs: 5 }),
    ]);

    expect(stats.classes["2xx"].count).toBe(2);
    expect(stats.classes["3xx"].count).toBe(1);
    expect(stats.classes["4xx"].count).toBe(1);
    expect(stats.classes["5xx"].count).toBe(1);
    expect(stats.classes.network.count).toBe(2);
    expect(stats.classes.timeout.count).toBe(1);
    expect(stats.errorPct).toBe(62.5);
    expect(stats.classes["4xx"].pct).toBe(12.5);
    expect(stats.classes.timeout.pct).toBe(12.5);
    const counted = Object.values(stats.classes).reduce((sum, item) => sum + item.count, 0);
    expect(counted).toBe(stats.requests);
  });

  it("uses the span from the first start to the last finish for rps", () => {
    const stats = tally([
      sample({ startMs: 1_000, durationMs: 100 }),
      sample({ startMs: 1_000, durationMs: 400 }),
    ]);
    expect(stats.windowMs).toBe(400);
    expect(stats.rps).toBe(5);
  });

  it("gives each operation its own latency and window", () => {
    const stats = tally([
      sample({ operationId: "getPet", startMs: 0, durationMs: 1_000, status: 200 }),
      sample({ operationId: "createPet", startMs: 0, durationMs: 50, status: 201 }),
      sample({ operationId: "createPet", startMs: 0, durationMs: 100, status: 500 }),
    ]);

    const getPet = stats.operations.find((op) => op.operationId === "getPet");
    const createPet = stats.operations.find((op) => op.operationId === "createPet");
    expect(stats.operations.map((op) => op.operationId)).toEqual(["createPet", "getPet"]);
    expect(getPet?.requests).toBe(1);
    expect(getPet?.rps).toBe(1);
    expect(getPet?.latency).toEqual({ p50: 1_000, p95: 1_000, p99: 1_000, max: 1_000 });
    expect(getPet?.errorPct).toBe(0);
    expect(createPet?.requests).toBe(2);
    expect(createPet?.windowMs).toBe(100);
    expect(createPet?.rps).toBe(20);
    expect(createPet?.latency).toEqual({ p50: 50, p95: 100, p99: 100, max: 100 });
    expect(createPet?.errorPct).toBe(50);
    expect(createPet?.classes["2xx"].count).toBe(1);
    expect(createPet?.classes["5xx"].count).toBe(1);
  });

  it("breaks stages out in order and keeps an empty stage", () => {
    const stats = tally(
      [
        sample({ stage: 0, startMs: 0, durationMs: 200, status: 200 }),
        sample({ stage: 2, startMs: 5_000, durationMs: 100, status: 404 }),
        sample({ stage: 2, startMs: 5_000, durationMs: 300, status: 200 }),
      ],
      3,
    );

    expect(stats.stages.map((stage) => stage.stage)).toEqual([0, 1, 2]);
    expect(stats.stages[0]).toMatchObject({ requests: 1, windowMs: 200, rps: 5, errorPct: 0 });
    expect(stats.stages[0]?.latency?.max).toBe(200);
    expect(stats.stages[1]).toMatchObject({ requests: 0, windowMs: 0, rps: 0, errorPct: 0 });
    expect(stats.stages[1]?.latency).toBeUndefined();
    expect(stats.stages[2]).toMatchObject({ requests: 2, windowMs: 300, errorPct: 50 });
    expect(stats.stages[2]?.classes["4xx"].count).toBe(1);
    expect(stats.stages[2]?.latency).toEqual({ p50: 100, p95: 300, p99: 300, max: 300 });
  });

  it("treats a zero-length window as no throughput", () => {
    const stats = tally([sample({ startMs: 50, durationMs: 0 })]);
    expect(stats.windowMs).toBe(0);
    expect(stats.rps).toBe(0);
    expect(stats.latency).toEqual({ p50: 0, p95: 0, p99: 0, max: 0 });
  });
});
