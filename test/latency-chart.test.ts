import { describe, expect, it } from "vitest";
import { chartBox, scaleChart } from "../src/latency-chart.js";

describe("scaleChart", () => {
  it("maps seconds and milliseconds onto the plot", () => {
    const plotW = chartBox.width - chartBox.padL - chartBox.padR;
    const plotH = chartBox.height - chartBox.padT - chartBox.padB;
    const geom = scaleChart(
      [
        { t: 0, p50: 0, p95: 50 },
        { t: 2, p50: 100, p95: 100 },
      ],
      [1000],
    );

    expect(geom.yMax).toBe(100);
    expect(geom.xMax).toBe(2);
    expect(geom.p50).toBe(`M${chartBox.padL} ${chartBox.padT + plotH} L${chartBox.padL + plotW} ${chartBox.padT}`);
    expect(geom.p95).toBe(`M${chartBox.padL} ${chartBox.padT + plotH / 2} L${chartBox.padL + plotW} ${chartBox.padT}`);
    expect(geom.markX).toEqual([chartBox.padL + plotW / 2]);
    expect(geom.plotTop).toBe(chartBox.padT);
    expect(geom.plotBottom).toBe(chartBox.padT + plotH);
  });

  it("breaks the line where a bucket has no percentile", () => {
    const geom = scaleChart([{ t: 0, p50: 10 }, { t: 1 }, { t: 2, p50: 10 }], []);
    expect(geom.p50.startsWith("M")).toBe(true);
    expect(geom.p50.includes("L")).toBe(false);
    expect(geom.p50.match(/M/g)?.length).toBe(2);
    expect(geom.p95).toBe("");
  });

  it("keeps a empty chart from dividing by zero", () => {
    const geom = scaleChart([], []);
    expect(geom.yMax).toBe(1);
    expect(geom.xMax).toBe(0);
    expect(geom.p50).toBe("");
    expect(geom.markX).toEqual([]);
  });
});
