import type { StatRow } from "./run-record.js";

export type LoadedRun = {
  overall: StatRow;
  operations: (StatRow & { operationId: string })[];
};

export type CompareTolerances = {
  latencyPct: number;
  errorPoints: number;
};

export type CompareRow = {
  name: string;
  metric: "p50" | "p95" | "p99" | "errors";
  oldValue?: number;
  newValue?: number;
  delta?: number;
  verdict: "ok" | "regression" | "only old" | "only new";
};

const LATENCY = ["p50", "p95", "p99"] as const;

export function parseRunRecord(value: unknown): LoadedRun {
  if (!isObj(value) || !isObj(value.overall) || !Array.isArray(value.operations)) {
    throw new Error("not a run record");
  }
  const operations = value.operations.map((op) => {
    if (!isObj(op) || typeof op.operationId !== "string" || !op.operationId.trim()) {
      throw new Error("not a run record");
    }
    return { operationId: op.operationId, ...parseStat(op) };
  });
  return { overall: parseStat(value.overall), operations };
}

export function compareRecords(older: LoadedRun, newer: LoadedRun, tolerances: CompareTolerances): CompareRow[] {
  const rows = rowsFor("all", older.overall, newer.overall, tolerances);
  const ids = [...new Set([...older.operations.map((op) => op.operationId), ...newer.operations.map((op) => op.operationId)])].sort();
  for (const id of ids) {
    const left = older.operations.find((op) => op.operationId === id);
    const right = newer.operations.find((op) => op.operationId === id);
    if (left && right) {
      rows.push(...rowsFor(id, left, right, tolerances));
      continue;
    }
    if (!left && !right) continue;
    const side: CompareRow["verdict"] = left ? "only old" : "only new";
    rows.push(...rowsFor(id, left, right, tolerances).map((row) => ({ ...row, verdict: side })));
  }
  return rows;
}

export function formatCompare(rows: CompareRow[]): string {
  const data = rows.map((row) => [
    row.name,
    row.metric,
    row.metric === "errors" ? pct(row.oldValue) : ms(row.oldValue),
    row.metric === "errors" ? pct(row.newValue) : ms(row.newValue),
    row.metric === "errors" ? points(row.delta) : msDelta(row.delta),
    row.verdict,
  ]);
  const header = ["name", "metric", "old", "new", "delta", "verdict"];
  const widths = header.map((label, index) => {
    let width = label.length;
    for (const row of data) width = Math.max(width, row[index]?.length ?? 0);
    return width;
  });
  const lines = [paint(header, widths)];
  for (const row of data) lines.push(paint(row, widths));
  return lines.join("\n");
}

function rowsFor(
  name: string,
  older: StatRow | undefined,
  newer: StatRow | undefined,
  tolerances: CompareTolerances,
): CompareRow[] {
  const rows: CompareRow[] = [];
  for (const metric of LATENCY) {
    const oldValue = older?.[metric];
    const newValue = newer?.[metric];
    if (oldValue === undefined && newValue === undefined) continue;
    rows.push(latencyRow(name, metric, oldValue, newValue, tolerances.latencyPct));
  }
  if (older || newer) {
    rows.push(errorRow(name, older?.errorPct, newer?.errorPct, tolerances.errorPoints));
  }
  return rows;
}

function latencyRow(
  name: string,
  metric: CompareRow["metric"],
  oldValue: number | undefined,
  newValue: number | undefined,
  latencyPct: number,
): CompareRow {
  if (oldValue === undefined || newValue === undefined) {
    return { name, metric, oldValue, newValue, verdict: oldValue === undefined ? "only new" : "only old" };
  }
  const regressed = oldValue === 0 ? newValue > 0 : ((newValue - oldValue) / oldValue) * 100 > latencyPct + 1e-9;
  return {
    name,
    metric,
    oldValue,
    newValue,
    delta: newValue - oldValue,
    verdict: regressed ? "regression" : "ok",
  };
}

function errorRow(name: string, oldValue: number | undefined, newValue: number | undefined, errorPoints: number): CompareRow {
  if (oldValue === undefined || newValue === undefined) {
    return { name, metric: "errors", oldValue, newValue, verdict: oldValue === undefined ? "only new" : "only old" };
  }
  const delta = newValue - oldValue;
  return {
    name,
    metric: "errors",
    oldValue,
    newValue,
    delta,
    verdict: delta > errorPoints + 1e-9 ? "regression" : "ok",
  };
}

function parseStat(node: Record<string, unknown>): StatRow {
  if (typeof node.errorPct !== "number" || !Number.isFinite(node.errorPct)) throw new Error("not a run record");
  const row: StatRow = {
    requests: numberOr(node.requests, 0),
    windowMs: numberOr(node.windowMs, 0),
    rps: numberOr(node.rps, 0),
    errorPct: node.errorPct,
  };
  for (const key of ["p50", "p95", "p99", "max"] as const) {
    if (node[key] === undefined) continue;
    if (typeof node[key] !== "number" || !Number.isFinite(node[key])) throw new Error("not a run record");
    row[key] = node[key];
  }
  return row;
}

function numberOr(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function isObj(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function paint(row: string[], widths: number[]): string {
  return row
    .map((value, index) => {
      const width = widths[index] ?? value.length;
      const gap = " ".repeat(Math.max(0, width - value.length));
      return index === 0 ? value + gap : gap + value;
    })
    .join("  ");
}

function ms(value: number | undefined): string {
  if (value === undefined) return "-";
  return `${trim(value)}ms`;
}

function msDelta(value: number | undefined): string {
  if (value === undefined) return "-";
  return `${sign(value)}${trim(value)}ms`;
}

function pct(value: number | undefined): string {
  if (value === undefined) return "-";
  return `${trim(value)}%`;
}

function points(value: number | undefined): string {
  if (value === undefined) return "-";
  return `${sign(value)}${trim(value)}pp`;
}

function sign(value: number): string {
  return value > 0 ? "+" : "";
}

function trim(value: number): string {
  return String(Math.round(value * 1000) / 1000);
}
