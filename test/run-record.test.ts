import { describe, expect, it } from "vitest";
import type { Sample } from "../src/drive-load.js";
import type { LoadPlan } from "../src/load-plan.js";
import { buildRecord, bucketTimeline } from "../src/run-record.js";
import type { RunStats } from "../src/stats.js";

function sample(overrides: Partial<Sample>): Sample {
  return {
    operationId: "getPet",
    stage: 0,
    startMs: 1_000,
    durationMs: 10,
    status: 200,
    ...overrides,
  };
}

describe("bucketTimeline", () => {
  it("groups requests by second and marks when each stage starts", () => {
    const samples = [
      sample({ startMs: 1_000, durationMs: 10, status: 200 }),
      sample({ startMs: 1_200, durationMs: 30, status: 500 }),
      sample({ stage: 1, operationId: "listPets", startMs: 2_500, durationMs: 40, status: 200 }),
    ];
    const timeline = bucketTimeline(samples);
    expect(timeline.originMs).toBe(1_000);
    expect(timeline.buckets).toEqual([
      { t: 0, requests: 2, errors: 1, p50: 10, p95: 30 },
      { t: 1, requests: 1, errors: 0, p50: 40, p95: 40 },
    ]);
    expect(timeline.stageMarks).toEqual([
      { stage: 0, tMs: 0 },
      { stage: 1, tMs: 1_500 },
    ]);
  });

  it("is empty when nothing was sent", () => {
    expect(bucketTimeline([])).toEqual({ originMs: 0, buckets: [], stageMarks: [] });
  });
});

describe("buildRecord", () => {
  it("round-trips through json with the stable fields", () => {
    const plan: LoadPlan = {
      mode: "concurrency",
      totalMs: 2_000,
      stages: [
        { target: 1, ms: 1_000 },
        { target: 2, ms: 1_000 },
      ],
      thresholds: [
        { metric: "p95", cmp: "<", ms: 300 },
        { operationId: "getPet", metric: "errors", cmp: "<", pct: 1 },
      ],
    };
    const stats = {
      requests: 3,
      windowMs: 1_540,
      rps: 1.5,
      errorPct: 33.33,
      latency: { p50: 30, p95: 40, p99: 40, max: 40 },
      classes: emptyClasses(),
      operations: [],
      stages: [],
    } as RunStats;
    const samples = [
      sample({ startMs: 5_000, durationMs: 10 }),
      sample({ startMs: 5_100, durationMs: 30, status: 404 }),
    ];
    const record = buildRecord({
      title: "Pets <shop>",
      version: "1",
      startedAt: new Date("2026-12-05T05:00:00.000Z"),
      finishedAt: new Date("2026-12-05T05:00:02.000Z"),
      baseUrl: "http://user:s3cret-token@127.0.0.1:9/v1?token=s3cret-token",
      plan,
      stats,
      verdicts: [
        { pass: false, line: "fail  p95 < 300ms  (40ms)", actual: 40 },
        { pass: false, line: "fail  getPet p95 < 200ms  (no samples)" },
      ],
      samples,
    });

    expect(JSON.parse(JSON.stringify(record))).toEqual(record);
    expect(record.startedAt).toBe("2026-12-05T05:00:00.000Z");
    expect(record.finishedAt).toBe("2026-12-05T05:00:02.000Z");
    expect(record.baseUrl).toBe("http://127.0.0.1:9/v1");
    expect(record.baseUrl).not.toContain("s3cret-token");
    expect(record.plan.thresholds).toEqual([
      { metric: "p95", cmp: "<", limit: 300, unit: "ms" },
      { operationId: "getPet", metric: "errors", cmp: "<", limit: 1, unit: "pct" },
    ]);
    expect(record.overall).toMatchObject({ requests: 3, p95: 40, errorPct: 33.33 });
    expect(record.thresholds[1]).toEqual({ pass: false, line: "fail  getPet p95 < 200ms  (no samples)" });
    expect(record.timeline).toEqual([{ t: 0, requests: 2, errors: 1, p50: 10, p95: 30 }]);
    expect(record.title).toBe("Pets <shop>");
  });
});

function emptyClasses(): RunStats["classes"] {
  const zero = { count: 0, pct: 0 };
  return { "2xx": zero, "3xx": zero, "4xx": zero, "5xx": zero, network: zero, timeout: zero };
}
