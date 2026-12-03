import type { Sample } from "./drive-load.js";

export type Latency = {
  p50: number;
  p95: number;
  p99: number;
  max: number;
};

export type ClassName = "2xx" | "3xx" | "4xx" | "5xx" | "network" | "timeout";

export type ClassStat = {
  count: number;
  pct: number;
};

export type Classes = Record<ClassName, ClassStat>;

export type Bucket = {
  requests: number;
  windowMs: number;
  rps: number;
  latency?: Latency;
  errorPct: number;
  classes: Classes;
};

export type OperationStats = Bucket & { operationId: string };
export type StageStats = Bucket & { stage: number };

export type RunStats = Bucket & {
  operations: OperationStats[];
  stages: StageStats[];
};

const CLASS_NAMES: ClassName[] = ["2xx", "3xx", "4xx", "5xx", "network", "timeout"];

// nearest rank, 1-based: ceil(p/100 * n)
export function nearestRank(values: number[], percentile: number): number | undefined {
  if (values.length === 0) return undefined;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.ceil((percentile / 100) * sorted.length);
  const index = Math.min(sorted.length, Math.max(1, rank)) - 1;
  return sorted[index];
}

export function tally(samples: Sample[], stageCount?: number): RunStats {
  const operations = [...new Set(samples.map((sample) => sample.operationId))].sort().map((operationId) => ({
    operationId,
    ...measure(samples.filter((sample) => sample.operationId === operationId)),
  }));

  let highest = -1;
  for (const sample of samples) if (sample.stage > highest) highest = sample.stage;
  const stagesToShow = Math.max(stageCount ?? 0, highest + 1);
  const stages: StageStats[] = [];
  for (let stage = 0; stage < stagesToShow; stage++) {
    stages.push({ stage, ...measure(samples.filter((sample) => sample.stage === stage)) });
  }

  return { ...measure(samples), operations, stages };
}

function measure(samples: Sample[]): Bucket {
  const requests = samples.length;
  const window = spanMs(samples);
  const durations = samples.map((sample) => sample.durationMs);
  const p50 = nearestRank(durations, 50);
  const p95 = nearestRank(durations, 95);
  const p99 = nearestRank(durations, 99);
  const max = maxOf(durations);
  const counts = emptyCounts();
  for (const sample of samples) counts[classify(sample)] += 1;

  const classes = {} as Classes;
  for (const name of CLASS_NAMES) {
    classes[name] = { count: counts[name], pct: share(counts[name], requests) };
  }
  const errors = counts["4xx"] + counts["5xx"] + counts.network + counts.timeout;

  const bucket: Bucket = {
    requests,
    windowMs: window,
    rps: window > 0 ? requests / (window / 1000) : 0,
    errorPct: share(errors, requests),
    classes,
  };
  if (p50 !== undefined && p95 !== undefined && p99 !== undefined && max !== undefined) {
    bucket.latency = { p50, p95, p99, max };
  }
  return bucket;
}

function classify(sample: Sample): ClassName {
  if (sample.error || sample.status === undefined) {
    return /time-?out|timed out/i.test(sample.error ?? "") ? "timeout" : "network";
  }
  const status = sample.status;
  if (status >= 200 && status < 300) return "2xx";
  if (status >= 300 && status < 400) return "3xx";
  if (status >= 400 && status < 500) return "4xx";
  if (status >= 500 && status < 600) return "5xx";
  return "network";
}

function spanMs(samples: Sample[]): number {
  if (samples.length === 0) return 0;
  let start = Infinity;
  let end = -Infinity;
  for (const sample of samples) {
    if (sample.startMs < start) start = sample.startMs;
    const stop = sample.startMs + sample.durationMs;
    if (stop > end) end = stop;
  }
  return Math.max(0, end - start);
}

function maxOf(values: number[]): number | undefined {
  if (values.length === 0) return undefined;
  let max = values[0] ?? 0;
  for (const value of values) if (value > max) max = value;
  return max;
}

function share(count: number, total: number): number {
  if (total === 0) return 0;
  return (count / total) * 100;
}

function emptyCounts(): Record<ClassName, number> {
  return { "2xx": 0, "3xx": 0, "4xx": 0, "5xx": 0, network: 0, timeout: 0 };
}
