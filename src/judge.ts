import { formatThreshold, type Cmp, type Threshold } from "./load-plan.js";

type Checked = {
  rps: number;
  errorPct: number;
  latency?: { p50: number; p95: number; p99: number };
};

export type Verdict = {
  pass: boolean;
  line: string;
  actual?: number;
};

export function judge(stats: Checked & { operations: (Checked & { operationId: string })[] }, thresholds: Threshold[]): Verdict[] {
  return thresholds.map((threshold) => verdict(stats, threshold));
}

export function verdictLines(verdicts: Verdict[]): string {
  return verdicts.map((verdict) => verdict.line).join("\n");
}

function verdict(stats: Checked & { operations: (Checked & { operationId: string })[] }, threshold: Threshold): Verdict {
  const label = formatThreshold(threshold);
  const bucket = threshold.operationId
    ? stats.operations.find((op) => op.operationId === threshold.operationId)
    : stats;
  if (!bucket) return { pass: false, line: `fail  ${label}  (no samples)` };

  const actual = readActual(bucket, threshold);
  if (actual === undefined) return { pass: false, line: `fail  ${label}  (no samples)` };

  const pass = compare(actual, threshold.cmp, limitOf(threshold));
  return { pass, line: `${pass ? "ok" : "fail"}  ${label}  (${shown(threshold, actual)})`, actual };
}

function readActual(bucket: Checked, threshold: Threshold): number | undefined {
  if (threshold.metric === "errors") return bucket.errorPct;
  if (threshold.metric === "throughput") return bucket.rps;
  return bucket.latency?.[threshold.metric];
}

function limitOf(threshold: Threshold): number {
  if (threshold.metric === "errors") return threshold.pct;
  if (threshold.metric === "throughput") return threshold.rps;
  return threshold.ms;
}

function compare(actual: number, cmp: Cmp, limit: number): boolean {
  if (cmp === "<") return actual < limit;
  if (cmp === "<=") return actual <= limit;
  if (cmp === ">") return actual > limit;
  return actual >= limit;
}

function shown(threshold: Threshold, actual: number): string {
  const text = plain(actual);
  if (threshold.metric === "errors") return `${text}%`;
  if (threshold.metric === "throughput") return `${text}rps`;
  return `${text}ms`;
}

function plain(n: number): string {
  const rounded = Math.round(n * 1000) / 1000;
  return String(rounded);
}
