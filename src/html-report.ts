import { chartBox, scaleChart } from "./latency-chart.js";
import type { RunRecord, StatRow } from "./run-record.js";

export function renderReport(record: RunRecord): string {
  const geom = scaleChart(record.timeline, record.stageMarks.map((mark) => mark.tMs));
  const marks = geom.markX
    .map((x) => `<line class="mark" x1="${coord(x)}" y1="${geom.plotTop}" x2="${coord(x)}" y2="${geom.plotBottom}" />`)
    .join("");
  const axisY = geom.plotBottom;
  const axis = `<line class="axis" x1="${chartBox.padL}" y1="${axisY}" x2="${chartBox.width - chartBox.padR}" y2="${axisY}" />`;
  const svg = `<svg viewBox="0 0 ${geom.width} ${geom.height}" width="${geom.width}" height="${geom.height}" role="img">
${axis}${marks}
<path class="p50" d="${geom.p50}" />
<path class="p95" d="${geom.p95}" />
<text class="legend" x="${chartBox.padL}" y="11">p50</text>
<text class="legend alt" x="${chartBox.padL + 36}" y="11">p95</text>
</svg>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${esc(record.title)}</title>
<style>
body { font: 14px/1.45 sans-serif; margin: 24px; color: #222; background: #fff; }
h1 { font-size: 20px; margin: 0 0 4px; }
h2 { font-size: 15px; margin: 20px 0 6px; }
.meta { color: #555; margin: 0 0 8px; }
table { border-collapse: collapse; margin: 0 0 8px; }
th, td { padding: 4px 10px; border-bottom: 1px solid #ddd; text-align: right; }
th:first-child, td:first-child { text-align: left; }
.ok { color: #1b5e34; }
.fail { color: #8a1f1f; }
svg { display: block; margin: 8px 0 12px; background: #f7f7f7; }
.axis { stroke: #ccc; }
.p50 { fill: none; stroke: #1f4e79; stroke-width: 1.5; }
.p95 { fill: none; stroke: #8d3b1d; stroke-width: 1.5; }
.mark { stroke: #bbb; stroke-dasharray: 3 3; }
.legend { font-size: 11px; fill: #1f4e79; }
.legend.alt { fill: #8d3b1d; }
ul { margin: 0; padding-left: 18px; }
</style>
</head>
<body>
<h1>${esc(record.title)}</h1>
<p class="meta">${esc(record.version)} | ${esc(record.baseUrl)} | ${esc(record.startedAt)}</p>
<h2>latency</h2>
${svg}
${table("overall", [{ name: "all", row: record.overall }])}
${table("stages", record.stages.map((stage) => ({ name: `stage ${stage.stage}`, row: stage })))}
${table("operations", record.operations.map((op) => ({ name: op.operationId, row: op })))}
<h2>thresholds</h2>
<ul>
${record.thresholds.map((item) => `<li class="${item.pass ? "ok" : "fail"}">${esc(item.line)}</li>`).join("\n")}
</ul>
</body>
</html>
`;
}

function table(caption: string, rows: { name: string; row: StatRow }[]): string {
  const body = rows
    .map((item) => {
      const row = item.row;
      return `<tr><td>${esc(item.name)}</td><td>${row.requests}</td><td>${num(row.rps)}</td><td>${ms(row.p50)}</td><td>${ms(row.p95)}</td><td>${ms(row.p99)}</td><td>${ms(row.max)}</td><td>${num(row.errorPct)}%</td></tr>`;
    })
    .join("");
  return `<h2>${esc(caption)}</h2><table><tr><th>name</th><th>requests</th><th>rps</th><th>p50</th><th>p95</th><th>p99</th><th>max</th><th>errors</th></tr>${body}</table>`;
}

function ms(value: number | undefined): string {
  if (value === undefined) return "-";
  return `${num(value)}ms`;
}

function num(value: number): string {
  return String(Math.round(value * 100) / 100);
}

function coord(value: number): string {
  return String(Math.round(value * 10) / 10);
}

export function esc(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
