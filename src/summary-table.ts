import type { Latency } from "./stats.js";

type Row = {
  requests: number;
  rps: number;
  errorPct: number;
  latency?: Latency;
};

const HEADERS = ["name", "requests", "rps", "p50", "p95", "p99", "max", "errors"];

export function formatSummary(stats: Row & { operations: (Row & { operationId: string })[]; stages: (Row & { stage: number })[] }): string {
  const data = [
    cells("all", stats),
    ...stats.stages.map((stage) => cells(`stage ${stage.stage}`, stage)),
    ...stats.operations.map((op) => cells(op.operationId, op)),
  ];
  const widths = HEADERS.map((header, index) => {
    let width = header.length;
    for (const row of data) width = Math.max(width, row[index]?.length ?? 0);
    return width;
  });

  const lines = [paint(HEADERS, widths)];
  for (const row of data) lines.push(paint(row, widths));
  return lines.join("\n");
}

function cells(name: string, row: Row): string[] {
  return [
    name,
    String(row.requests),
    num(row.rps),
    ms(row.latency?.p50),
    ms(row.latency?.p95),
    ms(row.latency?.p99),
    ms(row.latency?.max),
    `${num(row.errorPct)}%`,
  ];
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
  return `${num(value)}ms`;
}

function num(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  return String(rounded);
}
