import type { Sample } from "./drive-load.js";
import type { Verdict } from "./judge.js";
import type { LoadPlan, Threshold } from "./load-plan.js";
import { nearestRank, type Bucket, type RunStats } from "./stats.js";
import { visibleUrl } from "./dry-run.js";

export type StatRow = {
  requests: number;
  windowMs: number;
  rps: number;
  errorPct: number;
  p50?: number;
  p95?: number;
  p99?: number;
  max?: number;
};

export type ThresholdJson = {
  operationId?: string;
  metric: string;
  cmp: string;
  limit: number;
  unit: "ms" | "pct" | "rps";
};

export type TimeBucket = {
  t: number;
  requests: number;
  errors: number;
  p50?: number;
  p95?: number;
};

export type StageMark = {
  stage: number;
  tMs: number;
};

export type RunRecord = {
  title: string;
  version: string;
  startedAt: string;
  finishedAt: string;
  baseUrl: string;
  plan: {
    mode: LoadPlan["mode"];
    totalMs: number;
    stages: { target: number; ms: number }[];
    thresholds: ThresholdJson[];
  };
  overall: StatRow;
  operations: (StatRow & { operationId: string })[];
  stages: (StatRow & { stage: number })[];
  thresholds: { pass: boolean; line: string; actual?: number }[];
  timelineOrigin: string;
  timeline: TimeBucket[];
  stageMarks: StageMark[];
};

export function buildRecord(input: {
  title: string;
  version: string;
  startedAt: Date;
  finishedAt: Date;
  baseUrl: string;
  plan: LoadPlan;
  stats: RunStats;
  verdicts: Verdict[];
  samples: Sample[];
}): RunRecord {
  const timeline = bucketTimeline(input.samples);
  return {
    title: input.title,
    version: input.version,
    startedAt: input.startedAt.toISOString(),
    finishedAt: input.finishedAt.toISOString(),
    baseUrl: visibleUrl(input.baseUrl),
    plan: {
      mode: input.plan.mode,
      totalMs: input.plan.totalMs,
      stages: input.plan.stages.map((stage) => ({ target: stage.target, ms: stage.ms })),
      thresholds: input.plan.thresholds.map(thresholdJson),
    },
    overall: statRow(input.stats),
    operations: input.stats.operations.map((op) => ({ operationId: op.operationId, ...statRow(op) })),
    stages: input.stats.stages.map((stage) => ({ stage: stage.stage, ...statRow(stage) })),
    thresholds: input.verdicts.map((verdict) => {
      const item: RunRecord["thresholds"][number] = { pass: verdict.pass, line: verdict.line };
      if (verdict.actual !== undefined) item.actual = verdict.actual;
      return item;
    }),
    timelineOrigin: new Date(timeline.originMs || input.startedAt.getTime()).toISOString(),
    timeline: timeline.buckets,
    stageMarks: timeline.stageMarks,
  };
}

export function bucketTimeline(samples: Sample[]): { originMs: number; buckets: TimeBucket[]; stageMarks: StageMark[] } {
  if (samples.length === 0) return { originMs: 0, buckets: [], stageMarks: [] };
  let originMs = samples[0]?.startMs ?? 0;
  for (const sample of samples) if (sample.startMs < originMs) originMs = sample.startMs;

  let last = 0;
  const groups = new Map<number, Sample[]>();
  for (const sample of samples) {
    const sec = Math.floor((sample.startMs - originMs) / 1000);
    const group = groups.get(sec) ?? [];
    group.push(sample);
    groups.set(sec, group);
    if (sec > last) last = sec;
  }

  const buckets: TimeBucket[] = [];
  for (let t = 0; t <= last; t++) {
    const group = groups.get(t) ?? [];
    const durations = group.map((sample) => sample.durationMs);
    const p50 = nearestRank(durations, 50);
    const p95 = nearestRank(durations, 95);
    const bucket: TimeBucket = {
      t,
      requests: group.length,
      errors: group.filter(failed).length,
    };
    if (p50 !== undefined) bucket.p50 = p50;
    if (p95 !== undefined) bucket.p95 = p95;
    buckets.push(bucket);
  }

  const first = new Map<number, number>();
  for (const sample of samples) {
    const at = sample.startMs - originMs;
    const prev = first.get(sample.stage);
    if (prev === undefined || at < prev) first.set(sample.stage, at);
  }
  const stageMarks = [...first.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([stage, tMs]) => ({ stage, tMs }));

  return { originMs, buckets, stageMarks };
}

function failed(sample: Sample): boolean {
  if (sample.error || sample.status === undefined) return true;
  return sample.status < 200 || sample.status >= 400;
}

function statRow(bucket: Bucket): StatRow {
  const row: StatRow = {
    requests: bucket.requests,
    windowMs: bucket.windowMs,
    rps: bucket.rps,
    errorPct: bucket.errorPct,
  };
  if (!bucket.latency) return row;
  row.p50 = bucket.latency.p50;
  row.p95 = bucket.latency.p95;
  row.p99 = bucket.latency.p99;
  row.max = bucket.latency.max;
  return row;
}

function thresholdJson(threshold: Threshold): ThresholdJson {
  const base =
    threshold.metric === "errors"
      ? { metric: threshold.metric, cmp: threshold.cmp, limit: threshold.pct, unit: "pct" as const }
      : threshold.metric === "throughput"
        ? { metric: threshold.metric, cmp: threshold.cmp, limit: threshold.rps, unit: "rps" as const }
        : { metric: threshold.metric, cmp: threshold.cmp, limit: threshold.ms, unit: "ms" as const };
  return threshold.operationId ? { operationId: threshold.operationId, ...base } : base;
}
