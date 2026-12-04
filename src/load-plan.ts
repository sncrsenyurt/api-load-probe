export type Cmp = "<" | "<=" | ">" | ">=";

export type Threshold =
  | { operationId?: string; metric: "p50" | "p95" | "p99"; cmp: Cmp; ms: number }
  | { operationId?: string; metric: "errors"; cmp: Cmp; pct: number }
  | { operationId?: string; metric: "throughput"; cmp: Cmp; rps: number };

export type Stage = {
  target: number;
  ms: number;
};

export type LoadPlan = {
  mode: "rate" | "concurrency";
  stages: Stage[];
  totalMs: number;
  thresholds: Threshold[];
};

export type PlanInput = {
  rate?: number;
  concurrency?: number;
  duration?: string;
  ramp?: string;
  thresholds?: string[];
};

const TIME = /^(\d+(?:\.\d+)?)(ms|s|m|h)$/i;
const STAGE = /^(\d+)\s*:\s*(\S+)$/;
const THRESH =
  /^(p50|p95|p99|errors|throughput|rps)\s*(<=|>=|<|>)\s*(\d+(?:\.\d+)?)\s*(ms|s|%|rps)?$/i;
const METRIC_START = /^(p50|p95|p99|errors|throughput|rps)\b/i;

export function buildPlan(input: PlanInput): LoadPlan {
  const ramp = input.ramp?.trim() || undefined;
  if (input.rate !== undefined && input.concurrency !== undefined) {
    throw new Error("use --rate or --concurrency, not both");
  }
  if (ramp && (input.rate !== undefined || input.concurrency !== undefined)) {
    throw new Error("pass a ramp or a flat rate/concurrency, not both");
  }

  let mode: LoadPlan["mode"];
  let stages: Stage[];

  if (ramp) {
    mode = "concurrency";
    stages = parseRamp(ramp);
    if (input.duration) {
      const want = parseDuration(input.duration);
      const got = sumMs(stages);
      if (want !== got) throw new Error(`--duration does not match the ramp (${want}ms vs ${got}ms)`);
    }
  } else if (input.rate !== undefined) {
    assertCount(input.rate, "--rate");
    if (!input.duration) throw new Error("--rate needs --duration");
    mode = "rate";
    stages = [{ target: input.rate, ms: parseDuration(input.duration) }];
  } else if (input.concurrency !== undefined) {
    assertCount(input.concurrency, "--concurrency");
    if (!input.duration) throw new Error("--concurrency needs --duration");
    mode = "concurrency";
    stages = [{ target: input.concurrency, ms: parseDuration(input.duration) }];
  } else {
    throw new Error("need --rate, --concurrency, or --ramp");
  }

  return {
    mode,
    stages,
    totalMs: sumMs(stages),
    thresholds: parseThresholds(input.thresholds ?? []),
  };
}

export function parseDuration(raw: string): number {
  const text = raw.trim();
  const match = TIME.exec(text);
  if (!match) throw new Error(`bad duration: ${text || raw}`);
  const amount = Number(match[1]);
  const unit = match[2].toLowerCase();
  const mult = unit === "ms" ? 1 : unit === "s" ? 1000 : unit === "m" ? 60_000 : 3_600_000;
  const ms = amount * mult;
  if (!Number.isFinite(ms) || ms <= 0 || ms > Number.MAX_SAFE_INTEGER) {
    throw new Error(`bad duration: ${text}`);
  }
  if (Math.abs(ms - Math.round(ms)) > 1e-6) throw new Error(`bad duration: ${text}`);
  return Math.round(ms);
}

function parseRamp(raw: string): Stage[] {
  const bits = raw
    .split(",")
    .map((bit) => bit.trim())
    .filter(Boolean);
  if (bits.length === 0) throw new Error("ramp is empty");

  return bits.map((bit) => {
    const match = STAGE.exec(bit);
    if (!match) throw new Error(`bad ramp stage: ${bit}`);
    const target = Number(match[1]);
    if (!Number.isSafeInteger(target) || target <= 0) throw new Error(`bad ramp stage: ${bit}`);
    try {
      return { target, ms: parseDuration(match[2]) };
    } catch {
      throw new Error(`bad ramp stage: ${bit}`);
    }
  });
}

function parseThresholds(chunks: string[]): Threshold[] {
  const out: Threshold[] = [];
  for (const chunk of chunks) {
    for (const piece of chunk.split(",")) {
      const expr = piece.trim();
      if (!expr) continue;
      out.push(parseThreshold(expr));
    }
  }
  return out;
}

function parseThreshold(expr: string): Threshold {
  const { operationId, body } = peelOperation(expr);
  const match = THRESH.exec(body);
  if (!match) throw new Error(`bad threshold: ${expr}`);
  const name = match[1].toLowerCase();
  const cmp = asCmp(match[2], expr);
  const num = Number(match[3]);
  const unit = match[4]?.toLowerCase();

  if (name === "p50" || name === "p95" || name === "p99") {
    if (unit !== "ms" && unit !== "s") throw new Error(`${name} needs ms or s`);
    return stamp(operationId, { metric: name, cmp, ms: toWholeMs(num, unit, expr) });
  }

  if (name === "errors") {
    if (unit !== "%") throw new Error("errors needs a percent");
    if (num > 100) throw new Error("errors percent is above 100");
    return stamp(operationId, { metric: "errors" as const, cmp, pct: num });
  }

  if (unit !== undefined && unit !== "rps") throw new Error("throughput needs rps");
  return stamp(operationId, { metric: "throughput" as const, cmp, rps: num });
}

function peelOperation(expr: string): { operationId?: string; body: string } {
  const colon = expr.indexOf(":");
  if (colon <= 0) return { body: expr };
  const head = expr.slice(0, colon).trim();
  const rest = expr.slice(colon + 1).trim();
  if (!head || METRIC_START.test(head) || !METRIC_START.test(rest)) return { body: expr };
  if (/\s/.test(head)) throw new Error(`bad threshold: ${expr}`);
  return { operationId: head, body: rest };
}

function stamp<T extends Threshold>(operationId: string | undefined, threshold: T): T {
  if (!operationId) return threshold;
  return { ...threshold, operationId };
}

export function formatThreshold(threshold: Threshold): string {
  const body =
    threshold.metric === "errors"
      ? `errors ${threshold.cmp} ${threshold.pct}%`
      : threshold.metric === "throughput"
        ? `throughput ${threshold.cmp} ${threshold.rps}rps`
        : `${threshold.metric} ${threshold.cmp} ${threshold.ms}ms`;
  return threshold.operationId ? `${threshold.operationId} ${body}` : body;
}

function asCmp(raw: string, expr: string): Cmp {
  if (raw === "<" || raw === "<=" || raw === ">" || raw === ">=") return raw;
  throw new Error(`bad threshold: ${expr}`);
}

function toWholeMs(num: number, unit: "ms" | "s", expr: string): number {
  const ms = unit === "s" ? num * 1000 : num;
  if (!Number.isFinite(ms) || ms < 0) throw new Error(`bad threshold: ${expr}`);
  if (Math.abs(ms - Math.round(ms)) > 1e-6) throw new Error(`${expr} is not a whole number of ms`);
  return Math.round(ms);
}

function assertCount(n: number, flag: string): void {
  if (!Number.isSafeInteger(n) || n <= 0) throw new Error(`${flag} needs a positive integer`);
}

function sumMs(stages: Stage[]): number {
  return stages.reduce((sum, stage) => sum + stage.ms, 0);
}
