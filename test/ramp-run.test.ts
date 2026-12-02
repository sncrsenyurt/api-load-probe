import { describe, expect, it } from "vitest";
import type { LoadPlan } from "../src/load-plan.js";
import { runSchedule } from "../src/ramp-run.js";

function plan(mode: LoadPlan["mode"], stages: LoadPlan["stages"]): LoadPlan {
  return {
    mode,
    stages,
    totalMs: stages.reduce((sum, stage) => sum + stage.ms, 0),
    thresholds: [],
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe("runSchedule", () => {
  it("holds the concurrency and stops when the stage is over", async () => {
    let current = 0;
    let max = 0;
    let calls = 0;
    await runSchedule(plan("concurrency", [{ target: 3, ms: 40 }]), async () => {
      calls += 1;
      current += 1;
      max = Math.max(max, current);
      await sleep(80);
      current -= 1;
    });
    expect(max).toBe(3);
    expect(calls).toBe(3);
    expect(current).toBe(0);
  });

  it("replaces a worker when its request finishes", async () => {
    let current = 0;
    let max = 0;
    let calls = 0;
    await runSchedule(plan("concurrency", [{ target: 2, ms: 180 }]), async () => {
      calls += 1;
      current += 1;
      max = Math.max(max, current);
      await sleep(40);
      current -= 1;
    });
    expect(max).toBe(2);
    expect(calls).toBeGreaterThan(2);
  });

  it("walks stages one after another", async () => {
    const seen: number[] = [];
    await runSchedule(
      plan("concurrency", [
        { target: 1, ms: 30 },
        { target: 1, ms: 30 },
      ]),
      async (stage) => {
        seen.push(stage);
        await sleep(50);
      },
    );
    expect(seen).toEqual([0, 1]);
  });

  it("spreads a rate through the stage instead of bursting", async () => {
    const starts: number[] = [];
    const t0 = Date.now();
    await runSchedule(plan("rate", [{ target: 10, ms: 350 }]), async () => {
      starts.push(Date.now() - t0);
    });
    expect(starts.length).toBeGreaterThanOrEqual(3);
    expect(starts.length).toBeLessThanOrEqual(6);
    const spread = starts[starts.length - 1]! - starts[0]!;
    expect(spread).toBeGreaterThan(150);
  });
});
