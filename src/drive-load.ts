import { request, type APIRequestContext } from "playwright-core";
import type { ReadyCall } from "./fill-request.js";
import type { LoadPlan } from "./load-plan.js";
import { runSchedule } from "./ramp-run.js";

export type Sample = {
  operationId: string;
  stage: number;
  startMs: number;
  durationMs: number;
  status?: number;
  error?: string;
};

export type DriveOptions = {
  baseURL: string;
  calls: ReadyCall[];
  plan: LoadPlan;
  headers?: Record<string, string>;
  timeoutMs?: number;
};

export async function driveLoad(options: DriveOptions): Promise<Sample[]> {
  if (!options.calls.length) throw new Error("no requests to send");
  const samples: Sample[] = [];
  let cursor = 0;
  const timeoutMs = options.timeoutMs ?? 10_000;
  const ctx = await request.newContext({
    extraHTTPHeaders: options.headers,
    timeout: timeoutMs,
  });
  try {
    await runSchedule(options.plan, async (stage) => {
      const call = options.calls[cursor % options.calls.length];
      cursor += 1;
      if (!call) return;
      samples.push(await issue(ctx, options.baseURL, call, stage, timeoutMs));
    });
  } finally {
    await ctx.dispose().catch(() => undefined);
  }
  return samples;
}

export function summarize(samples: Sample[], stages?: number): string {
  const stageCount = stages ?? new Set(samples.map((sample) => sample.stage)).size;
  const lines = [`sent ${samples.length} across ${stageCount} stages`];
  const byOp = new Map<string, Map<string, number>>();
  for (const sample of samples) {
    const bucket = sample.error ? "error" : String(sample.status ?? "error");
    let counts = byOp.get(sample.operationId);
    if (!counts) {
      counts = new Map();
      byOp.set(sample.operationId, counts);
    }
    counts.set(bucket, (counts.get(bucket) ?? 0) + 1);
  }
  for (const [id, counts] of byOp) {
    const parts = [...counts.entries()].map(([name, count]) => `${name} x${count}`);
    lines.push(`  ${id}  ${parts.join(", ")}`);
  }
  return lines.join("\n");
}

async function issue(
  ctx: APIRequestContext,
  baseURL: string,
  call: ReadyCall,
  stage: number,
  timeoutMs: number,
): Promise<Sample> {
  const startMs = Date.now();
  try {
    const res = await ctx.fetch(callUrl(baseURL, call), {
      method: call.method,
      ...(call.json !== undefined ? { data: call.json } : {}),
      timeout: timeoutMs,
      failOnStatusCode: false,
    });
    return {
      operationId: call.operationId,
      stage,
      startMs,
      durationMs: Date.now() - startMs,
      status: res.status(),
    };
  } catch (err) {
    return {
      operationId: call.operationId,
      stage,
      startMs,
      durationMs: Math.max(0, Date.now() - startMs),
      error: scrub(err),
    };
  }
}

function callUrl(baseURL: string, call: ReadyCall): string {
  const base = baseURL.endsWith("/") ? baseURL.slice(0, -1) : baseURL;
  const path = call.path.startsWith("/") ? call.path : `/${call.path}`;
  const query = new URLSearchParams(call.query).toString();
  return query ? `${base}${path}?${query}` : `${base}${path}`;
}

function scrub(err: unknown): string {
  const raw = err instanceof Error && err.message ? err.message : "network error";
  const line = raw.split(/\r?\n/, 1)[0] ?? "network error";
  return line
    .replace(/https?:\/\/\S+/gi, "url")
    .replace(/\b[\w.+-]+:[^\s@/]+@/g, "")
    .replace(/bearer\s+\S+/gi, "bearer")
    .slice(0, 180);
}
