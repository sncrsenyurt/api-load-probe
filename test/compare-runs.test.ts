import { describe, expect, it } from "vitest";
import { compareRecords, formatCompare, parseRunRecord, type LoadedRun } from "../src/compare-runs.js";

const defaults = { latencyPct: 10, errorPoints: 0.5 };

function run(partial: {
  p50?: number;
  p95?: number;
  p99?: number;
  errorPct?: number;
  operations?: LoadedRun["operations"];
}): LoadedRun {
  return {
    overall: {
      requests: 1,
      windowMs: 1,
      rps: 1,
      errorPct: partial.errorPct ?? 0,
      p50: partial.p50,
      p95: partial.p95,
      p99: partial.p99,
    },
    operations: partial.operations ?? [],
  };
}

function op(operationId: string, fields: { p50?: number; p95?: number; p99?: number; errorPct?: number }): LoadedRun["operations"][number] {
  return {
    operationId,
    requests: 1,
    windowMs: 1,
    rps: 1,
    errorPct: fields.errorPct ?? 0,
    p50: fields.p50,
    p95: fields.p95,
    p99: fields.p99,
  };
}

describe("compareRecords", () => {
  it("accepts growth inside the default tolerances", () => {
    const rows = compareRecords(
      run({ p50: 100, p95: 200, p99: 300, errorPct: 1 }),
      run({ p50: 110, p95: 220, p99: 330, errorPct: 1.5 }),
      defaults,
    );
    expect(rows.map((row) => [row.metric, row.verdict])).toEqual([
      ["p50", "ok"],
      ["p95", "ok"],
      ["p99", "ok"],
      ["errors", "ok"],
    ]);
    expect(rows[1]).toMatchObject({ oldValue: 200, newValue: 220, delta: 20 });
    expect(rows[3]).toMatchObject({ delta: 0.5 });
  });

  it("flags latency and error rate just past the tolerance", () => {
    const rows = compareRecords(
      run({ p95: 100, errorPct: 1, operations: [op("getPet", { p50: 10, errorPct: 0 })] }),
      run({ p95: 111, errorPct: 1.6, operations: [op("getPet", { p50: 12, errorPct: 0 })] }),
      defaults,
    );
    const globalP95 = rows.find((row) => row.name === "all" && row.metric === "p95");
    const errors = rows.find((row) => row.name === "all" && row.metric === "errors");
    const pet = rows.find((row) => row.name === "getPet" && row.metric === "p50");
    expect(globalP95?.verdict).toBe("regression");
    expect(errors?.verdict).toBe("regression");
    expect(pet?.verdict).toBe("regression");
  });

  it("does not flag a faster run or a lower error rate", () => {
    const rows = compareRecords(run({ p50: 80, p95: 90, errorPct: 2 }), run({ p50: 10, p95: 20, errorPct: 0.1 }), defaults);
    expect(rows.every((row) => row.verdict === "ok")).toBe(true);
  });

  it("treats a zero baseline as no room to grow", () => {
    const same = compareRecords(run({ p95: 0, errorPct: 0 }), run({ p95: 0, errorPct: 0 }), defaults);
    const worse = compareRecords(run({ p95: 0 }), run({ p95: 5 }), defaults);
    expect(same.find((row) => row.metric === "p95")?.verdict).toBe("ok");
    expect(worse.find((row) => row.metric === "p95")?.verdict).toBe("regression");
  });

  it("uses a tighter tolerance when asked", () => {
    const rows = compareRecords(run({ p95: 100, errorPct: 1 }), run({ p95: 105, errorPct: 1.4 }), {
      latencyPct: 4,
      errorPoints: 0.3,
    });
    expect(rows.find((row) => row.metric === "p95")?.verdict).toBe("regression");
    expect(rows.find((row) => row.metric === "errors")?.verdict).toBe("regression");
  });

  it("notes operations and percentiles that exist on only one side", () => {
    const rows = compareRecords(
      run({
        p95: 10,
        operations: [op("gone", { p95: 15, errorPct: 1 }), op("shared", { p95: 20, p99: 40 })],
      }),
      run({
        p95: 10,
        operations: [op("fresh", { p50: 8, errorPct: 0 }), op("shared", { p95: 21 })],
      }),
      defaults,
    );
    expect(rows.filter((row) => row.name === "gone").map((row) => row.verdict)).toEqual(["only old", "only old"]);
    expect(rows.filter((row) => row.name === "fresh").map((row) => [row.metric, row.verdict])).toEqual([
      ["p50", "only new"],
      ["errors", "only new"],
    ]);
    const shared = rows.filter((row) => row.name === "shared");
    expect(shared.map((row) => [row.metric, row.verdict])).toEqual([
      ["p95", "ok"],
      ["p99", "only old"],
      ["errors", "ok"],
    ]);
    expect(rows.some((row) => row.verdict === "regression")).toBe(false);
  });
});

describe("formatCompare", () => {
  it("prints old, new, delta, and the verdict", () => {
    const rows = compareRecords(run({ p95: 100, errorPct: 1 }), run({ p95: 130, errorPct: 1.2 }), defaults);
    const text = formatCompare(rows);
    const lines = text.split("\n");
    expect(lines[0]).toContain("old");
    expect(lines[0]).toContain("delta");
    expect(lines[0]).toContain("verdict");
    const p95 = lines.find((line) => line.includes("p95"));
    expect(p95).toContain("100ms");
    expect(p95).toContain("130ms");
    expect(p95).toContain("+30ms");
    expect(p95).toContain("regression");
    const errors = lines.find((line) => line.includes("errors"));
    expect(errors).toContain("+0.2pp");
    expect(errors).toContain("ok");
  });
});

describe("parseRunRecord", () => {
  it("reads the fields compare needs and rejects a bad shape", () => {
    const loaded = parseRunRecord({
      overall: { requests: 2, errorPct: 0, p95: 40 },
      operations: [{ operationId: "getPet", errorPct: 0, p95: 40 }],
    });
    expect(loaded.overall.p95).toBe(40);
    expect(loaded.operations[0]?.operationId).toBe("getPet");
    expect(() => parseRunRecord({ title: "nope" })).toThrow(/not a run record/);
    expect(() => parseRunRecord({ overall: { errorPct: "1" }, operations: [] })).toThrow(/not a run record/);
    expect(() => parseRunRecord({ overall: { errorPct: 0, p95: "slow" }, operations: [] })).toThrow(/not a run record/);
  });
});
