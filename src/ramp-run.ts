import type { LoadPlan } from "./load-plan.js";

export async function runSchedule(plan: LoadPlan, send: (stage: number) => Promise<void>): Promise<void> {
  for (let stage = 0; stage < plan.stages.length; stage++) {
    const step = plan.stages[stage];
    if (!step) continue;
    if (plan.mode === "rate") await pace(stage, step.target, step.ms, send);
    else await pool(stage, step.target, step.ms, send);
  }
}

async function pool(stage: number, workers: number, ms: number, send: (stage: number) => Promise<void>) {
  const stopAt = Date.now() + ms;
  const jobs: Promise<void>[] = [];
  for (let i = 0; i < workers; i++) jobs.push(pump(stopAt, stage, send));
  await Promise.all(jobs);
}

async function pump(stopAt: number, stage: number, send: (stage: number) => Promise<void>) {
  while (Date.now() < stopAt) await send(stage);
}

async function pace(stage: number, rps: number, ms: number, send: (stage: number) => Promise<void>) {
  const start = Date.now();
  const gap = 1000 / rps;
  const pending: Promise<void>[] = [];
  let sent = 0;
  while (Date.now() - start < ms) {
    const wait = start + sent * gap - Date.now();
    if (wait > 0) await sleep(wait);
    if (Date.now() - start >= ms) break;
    pending.push(send(stage));
    sent += 1;
  }
  await Promise.all(pending);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
