#!/usr/bin/env node
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { driveLoad, summarize } from "./drive-load.js";
import { formatDryRun } from "./dry-run.js";
import { fillRequest } from "./fill-request.js";
import { buildPlan } from "./load-plan.js";
import { loadSpec } from "./openapi-read.js";
import { tally } from "./stats.js";
import { HelpRequested, UsageError, parseArgs, usage, type Header } from "./probe-argv.js";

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
    const baseUrl = args.baseUrl ?? spec.servers.find((server) => /^https?:\/\//i.test(server));
    if (args.dryRun) {
      console.log(
        formatDryRun({
          specLocation: args.spec,
          spec,
          plan,
          baseUrl,
          headerCount: args.headers.length,
          out: args.out,
        }),
      );
      return 0;
    }
    if (!baseUrl) throw new Error("need a base url");
    const samples = await driveLoad({
      baseURL: baseUrl,
      calls: spec.operations.map(fillRequest),
      plan,
      headers: headerRecord(args.headers),
    });
    const stats = tally(samples, plan.stages.length);
    console.log(summarize(samples, stats.stages.length));
    return 0;
  } catch (err) {
    console.error(`api-load-probe: ${messageOf(err)}`);
    return 1;
  }
}

function headerRecord(headers: Header[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const header of headers) out[header.name] = header.value;
  return out;
}

function messageOf(err: unknown): string {
  const raw = err instanceof Error && err.message ? err.message : "failed";
  const line = raw.split(/\r?\n/, 1)[0] ?? "failed";
  return line
    .replace(/https?:\/\/\S+/gi, "url")
    .replace(/\b[\w.+-]+:[^\s@/]+@/g, "")
    .replace(/bearer\s+\S+/gi, "bearer")
    .slice(0, 200);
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
