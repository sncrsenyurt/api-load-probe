#!/usr/bin/env node
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { formatDryRun } from "./dry-run.js";
import { buildPlan } from "./load-plan.js";
import { loadSpec } from "./openapi-read.js";
import { HelpRequested, UsageError, parseArgs, usage } from "./probe-argv.js";

export async function run(argv: string[]): Promise<number> {
  let args;
  try {
    args = parseArgs(argv);
  } catch (err) {
    if (err instanceof HelpRequested) {
      console.log(usage());
      return 0;
    }
    console.error(`api-load-probe: ${messageOf(err)}`);
    if (err instanceof UsageError) console.error(usage());
    return 1;
  }

  try {
    const spec = await loadSpec(args.spec, {
      operationIds: args.ops,
      methods: args.methods,
      paths: args.paths,
    });
    const plan = buildPlan({
      rate: args.rate,
      concurrency: args.concurrency,
      duration: args.duration,
      ramp: args.ramp,
      thresholds: args.thresholds,
    });
    console.log(
      formatDryRun({
        specLocation: args.spec,
        spec,
        plan,
        baseUrl: args.baseUrl ?? spec.servers[0],
        headerCount: args.headers.length,
        out: args.out,
      }),
    );
    return 0;
  } catch (err) {
    console.error(`api-load-probe: ${messageOf(err)}`);
    return 1;
  }
}

function messageOf(err: unknown): string {
  return err instanceof Error && err.message ? err.message : "failed";
}

function startedAsCli(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return import.meta.url === pathToFileURL(realpathSync(entry)).href;
  } catch {
    return false;
  }
}

if (startedAsCli()) {
  run(process.argv.slice(2))
    .then((code) => {
      if (code) process.exitCode = code;
    })
    .catch(() => {
      console.error("api-load-probe: failed");
      process.exitCode = 1;
    });
}
