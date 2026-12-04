import { describe, expect, it } from "vitest";
import { judge } from "../src/judge.js";

function run(partial: {
  rps?: number;
  errorPct?: number;
  p95?: number;
  p50?: number;
  p99?: number;
  operations?: {
    operationId: string;
    rps?: number;
    errorPct?: number;
    p50?: number;
    p95?: number;
    p99?: number;
  }[];
}) {
  const latency =
    partial.p50 !== undefined || partial.p95 !== undefined || partial.p99 !== undefined
      ? { p50: partial.p50 ?? 0, p95: partial.p95 ?? 0, p99: partial.p99 ?? 0 }
      : undefined;
  return {
    rps: partial.rps ?? 0,
    errorPct: partial.errorPct ?? 0,
    latency,
    operations: (partial.operations ?? []).map((op) => ({
      operationId: op.operationId,
      rps: op.rps ?? 0,
      errorPct: op.errorPct ?? 0,
      latency:
        op.p50 !== undefined || op.p95 !== undefined || op.p99 !== undefined
          ? { p50: op.p50 ?? 0, p95: op.p95 ?? 0, p99: op.p99 ?? 0 }
          : undefined,
    })),
  };
}

describe("judge", () => {
  it("passes when the value is inside the limit", () => {
    const verdicts = judge(run({ p95: 120, errorPct: 0, rps: 25 }), [
      { metric: "p95", cmp: "<", ms: 300 },
      { metric: "errors", cmp: "<", pct: 1 },
      { metric: "throughput", cmp: ">", rps: 10 },
    ]);
    expect(verdicts.map((item) => item.pass)).toEqual([true, true, true]);
    expect(verdicts[0]?.line).toBe("ok  p95 < 300ms  (120ms)");
    expect(verdicts[1]?.line).toBe("ok  errors < 1%  (0%)");
    expect(verdicts[2]?.line).toBe("ok  throughput > 10rps  (25rps)");
  });

  it("fails when the value is outside, and treats the limit as exact", () => {
    const onLimit = judge(run({ p95: 300, p99: 300, errorPct: 1, rps: 10 }), [
      { metric: "p95", cmp: "<", ms: 300 },
      { metric: "p95", cmp: "<=", ms: 300 },
      { metric: "p99", cmp: ">", ms: 300 },
      { metric: "p99", cmp: ">=", ms: 300 },
      { metric: "errors", cmp: "<", pct: 1 },
      { metric: "errors", cmp: "<=", pct: 1 },
      { metric: "throughput", cmp: ">", rps: 10 },
      { metric: "throughput", cmp: ">=", rps: 10 },
    ]);
    expect(onLimit.map((item) => item.pass)).toEqual([false, true, false, true, false, true, false, true]);
    expect(onLimit[0]?.line).toBe("fail  p95 < 300ms  (300ms)");
    expect(onLimit[4]?.line).toBe("fail  errors < 1%  (1%)");
  });

  it("checks one operation on its own numbers", () => {
    const verdicts = judge(
      run({
        p95: 400,
        operations: [
          { operationId: "getUser", p95: 80, errorPct: 0, rps: 12 },
          { operationId: "listPets", p95: 900, errorPct: 4, rps: 2 },
        ],
      }),
      [
        { operationId: "getUser", metric: "p95", cmp: "<", ms: 200 },
        { operationId: "listPets", metric: "errors", cmp: "<", pct: 1 },
        { metric: "p95", cmp: "<", ms: 500 },
      ],
    );
    expect(verdicts.map((item) => item.pass)).toEqual([true, false, true]);
    expect(verdicts[0]?.line).toBe("ok  getUser p95 < 200ms  (80ms)");
    expect(verdicts[1]?.line).toBe("fail  listPets errors < 1%  (4%)");
    expect(verdicts[2]?.line).toBe("ok  p95 < 500ms  (400ms)");
  });

  it("fails a check for an operation that never ran", () => {
    const verdicts = judge(run({ p95: 10, operations: [{ operationId: "listPets", p95: 10 }] }), [
      { operationId: "getUser", metric: "p95", cmp: "<", ms: 200 },
    ]);
    expect(verdicts).toEqual([{ pass: false, line: "fail  getUser p95 < 200ms  (no samples)" }]);
  });

  it("fails a latency check when the run recorded no durations", () => {
    const verdicts = judge(run({ rps: 0, errorPct: 0 }), [
      { metric: "p95", cmp: "<", ms: 300 },
      { metric: "errors", cmp: "<", pct: 1 },
      { metric: "throughput", cmp: ">", rps: 1 },
    ]);
    expect(verdicts.map((item) => item.pass)).toEqual([false, true, false]);
    expect(verdicts[0]?.line).toBe("fail  p95 < 300ms  (no samples)");
    expect(verdicts[2]?.line).toBe("fail  throughput > 1rps  (0rps)");
  });
});
