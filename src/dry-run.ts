import type { LoadPlan, Threshold } from "./load-plan.js";
import type { SpecSheet } from "./openapi-read.js";

export type DryRunView = {
  specLocation: string;
  spec: SpecSheet;
  plan: LoadPlan;
  baseUrl?: string;
  headerCount: number;
  out?: string;
};

export function formatDryRun(view: DryRunView): string {
  const lines = [
    "dry run, no requests sent",
    `spec: ${visibleUrl(view.specLocation)}`,
    `  ${view.spec.title} ${view.spec.version}`,
    `base url: ${view.baseUrl ? visibleUrl(view.baseUrl) : "(none)"}`,
    `load: ${view.plan.mode}, ${formatMs(view.plan.totalMs)}`,
  ];

  for (const stage of view.plan.stages) {
    lines.push(`  ${stage.target} for ${formatMs(stage.ms)}`);
  }

  lines.push(`ops: ${view.spec.operations.length}`);
  for (const op of view.spec.operations) {
    lines.push(op.operationId ? `  ${op.method} ${op.path}  ${op.operationId}` : `  ${op.method} ${op.path}`);
  }

  if (view.plan.thresholds.length) {
    lines.push("thresholds:");
    for (const threshold of view.plan.thresholds) lines.push(`  ${formatThreshold(threshold)}`);
  }
  if (view.headerCount > 0) lines.push(`headers: ${view.headerCount}`);
  if (view.out) lines.push(`out: ${view.out}`);

  return lines.join("\n");
}

export function visibleUrl(value: string): string {
  if (!/^https?:\/\//i.test(value)) return value;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return "url";
  }
  if (!url.username && !url.password && !url.search && !url.hash) return value;
  url.username = "";
  url.password = "";
  url.search = "";
  url.hash = "";
  return url.toString();
}

function formatMs(ms: number): string {
  if (ms % 3_600_000 === 0) return `${ms / 3_600_000}h`;
  if (ms % 60_000 === 0) return `${ms / 60_000}m`;
  if (ms % 1000 === 0) return `${ms / 1000}s`;
  return `${ms}ms`;
}

function formatThreshold(threshold: Threshold): string {
  if (threshold.metric === "errors") return `errors ${threshold.cmp} ${threshold.pct}%`;
  if (threshold.metric === "throughput") return `throughput ${threshold.cmp} ${threshold.rps}rps`;
  return `${threshold.metric} ${threshold.cmp} ${threshold.ms}ms`;
}
