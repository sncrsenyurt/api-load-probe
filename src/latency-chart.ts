export const chartBox = {
  width: 640,
  height: 200,
  padL: 40,
  padR: 12,
  padT: 12,
  padB: 24,
};

export type ChartPoint = {
  t: number;
  p50?: number;
  p95?: number;
};

export type ChartGeom = {
  width: number;
  height: number;
  yMax: number;
  xMax: number;
  p50: string;
  p95: string;
  markX: number[];
  plotTop: number;
  plotBottom: number;
};

export function scaleChart(points: ChartPoint[], marksMs: number[]): ChartGeom {
  const { width, height, padL, padR, padT, padB } = chartBox;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  let yMax = 1;
  let xMax = 0;
  for (const point of points) {
    if (point.t > xMax) xMax = point.t;
    if (point.p50 !== undefined && point.p50 > yMax) yMax = point.p50;
    if (point.p95 !== undefined && point.p95 > yMax) yMax = point.p95;
  }
  for (const mark of marksMs) {
    const sec = mark / 1000;
    if (sec > xMax) xMax = sec;
  }

  const xOf = (sec: number) => padL + (xMax === 0 ? 0 : (sec / xMax) * plotW);
  const yOf = (ms: number) => padT + plotH - (ms / yMax) * plotH;

  return {
    width,
    height,
    yMax,
    xMax,
    p50: linePath(points, "p50", xOf, yOf),
    p95: linePath(points, "p95", xOf, yOf),
    markX: marksMs.map((ms) => xOf(ms / 1000)),
    plotTop: padT,
    plotBottom: padT + plotH,
  };
}

function linePath(
  points: ChartPoint[],
  key: "p50" | "p95",
  xOf: (sec: number) => number,
  yOf: (ms: number) => number,
): string {
  let path = "";
  let drawing = false;
  for (const point of points) {
    const value = point[key];
    if (value === undefined) {
      drawing = false;
      continue;
    }
    const cmd = drawing ? "L" : "M";
    path += `${path ? " " : ""}${cmd}${coord(xOf(point.t))} ${coord(yOf(value))}`;
    drawing = true;
  }
  return path;
}

function coord(value: number): string {
  return String(Math.round(value * 10) / 10);
}
