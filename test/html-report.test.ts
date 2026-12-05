import { describe, expect, it } from "vitest";
import { renderReport } from "../src/html-report.js";
import type { RunRecord } from "../src/run-record.js";

const record: RunRecord = {
  title: "Pets <&>",
  version: "1",
  startedAt: "2026-12-05T05:00:00.000Z",
  finishedAt: "2026-12-05T05:00:02.000Z",
  baseUrl: "http://127.0.0.1:9/v1",
  plan: {
    mode: "concurrency",
    totalMs: 2000,
    stages: [{ target: 1, ms: 2000 }],
    thresholds: [{ metric: "p95", cmp: "<", limit: 300, unit: "ms" }],
  },
  overall: { requests: 2, windowMs: 100, rps: 20, errorPct: 0, p50: 10, p95: 30, p99: 30, max: 30 },
  operations: [{ operationId: "get<script>", requests: 2, windowMs: 100, rps: 20, errorPct: 0, p50: 10, p95: 30, p99: 30, max: 30 }],
  stages: [{ stage: 0, requests: 2, windowMs: 100, rps: 20, errorPct: 0, p50: 10, p95: 30, p99: 30, max: 30 }],
  thresholds: [{ pass: false, line: "fail  p95 < 300ms  (30ms)", actual: 30 }],
  timelineOrigin: "2026-12-05T05:00:00.000Z",
  timeline: [
    { t: 0, requests: 2, errors: 0, p50: 10, p95: 30 },
    { t: 1, requests: 1, errors: 0, p50: 20, p95: 20 },
  ],
  stageMarks: [{ stage: 0, tMs: 0 }],
};

describe("renderReport", () => {
  const html = renderReport(record);

  it("is one file with an inline chart and no remote assets", () => {
    expect(html).toContain("<svg");
    expect(html).toContain("<style>");
    expect(html).toContain('class="p50"');
    expect(html).toContain('class="p95"');
    expect(html).toContain('class="mark"');
    expect(html).not.toMatch(/<script\b/i);
    expect(html).not.toMatch(/<link\b/i);
    expect(html).not.toMatch(/\s(?:src|href)\s*=\s*["']https?:/i);
    expect(html).not.toMatch(/@import|url\s*\(/i);
  });

  it("escapes spec text", () => {
    expect(html).toContain("Pets &lt;&amp;&gt;");
    expect(html).toContain("get&lt;script&gt;");
    expect(html).not.toContain("Pets <&>");
    expect(html).not.toContain("get<script>");
    expect(html).toContain("fail  p95 &lt; 300ms  (30ms)");
  });
});
