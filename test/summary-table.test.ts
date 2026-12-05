import { describe, expect, it } from "vitest";
import { formatSummary } from "../src/summary-table.js";

function cells(line: string): string[] {
  return line.trim().split(/\s{2,}/);
}

describe("formatSummary", () => {
  const text = formatSummary({
    requests: 6,
    rps: 2.5,
    errorPct: 16.67,
    latency: { p50: 10, p95: 40, p99: 80, max: 100 },
    stages: [
      { stage: 0, requests: 4, rps: 4, errorPct: 0, latency: { p50: 8, p95: 20, p99: 30, max: 30 } },
      { stage: 1, requests: 0, rps: 0, errorPct: 0 },
    ],
    operations: [
      { operationId: "getPet", requests: 4, rps: 2, errorPct: 25, latency: { p50: 10, p95: 40, p99: 80, max: 100 } },
      { operationId: "list", requests: 2, rps: 1, errorPct: 0, latency: { p50: 5, p95: 9, p99: 9, max: 9 } },
    ],
  });
  const lines = text.split("\n");

  it("lines the columns up under the header", () => {
    expect(cells(lines[0] ?? "")).toEqual(["name", "requests", "rps", "p50", "p95", "p99", "max", "errors"]);
    expect(cells(lines[1] ?? "")).toEqual(["all", "6", "2.5", "10ms", "40ms", "80ms", "100ms", "16.67%"]);
    expect(cells(lines[2] ?? "")).toEqual(["stage 0", "4", "4", "8ms", "20ms", "30ms", "30ms", "0%"]);
    expect(cells(lines[3] ?? "")).toEqual(["stage 1", "0", "0", "-", "-", "-", "-", "0%"]);
    expect(cells(lines[4] ?? "")).toEqual(["getPet", "4", "2", "10ms", "40ms", "80ms", "100ms", "25%"]);
    expect(cells(lines[5] ?? "")).toEqual(["list", "2", "1", "5ms", "9ms", "9ms", "9ms", "0%"]);
  });

  it("right-aligns the numbers with the header", () => {
    const header = lines[0] ?? "";
    for (const label of ["requests", "rps", "p50", "p95", "p99", "max", "errors"]) {
      const end = header.indexOf(label) + label.length;
      for (const line of lines.slice(1)) {
        expect(line[end - 1]).not.toBe(" ");
        expect(line[end] === " " || line[end] === undefined).toBe(true);
      }
    }
  });
});
