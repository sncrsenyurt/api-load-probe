#!/usr/bin/env node
import { writeFile } from "node:fs/promises";
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { compareCli } from "./compare-cli.js";
import { driveLoad } from "./drive-load.js";
import { formatDryRun } from "./dry-run.js";
import { fillRequest } from "./fill-request.js";
import { judge, verdictLines } from "./judge.js";
import { buildPlan } from "./load-plan.js";
import { renderReport } from "./html-report.js";
import { buildRecord } from "./run-record.js";
import { loadSpec } from "./openapi-read.js";
import { selectOps } from "./pick-ops.js";
import { tally } from "./stats.js";
import { formatSummary } from "./summary-table.js";
import { HelpRequested, UsageError, parseArgs, usage, type Header } from "./probe-argv.js";

export async function run(argv: string[]): Promise<number> {
  if (argv[0] === "compare") return compareCli(argv.slice(1));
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
    const loaded = await loadSpec(args.spec, {
      operationIds: args.ops,
      methods: args.methods,
      paths: args.paths,
    });
    const spec = { ...loaded, operations: selectOps(loaded.operations, args.only, args.skip) };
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
    const startedAt = new Date();
    const samples = await driveLoad({
      baseURL: baseUrl,
      calls: spec.operations.map(fillRequest),
      plan,
      headers: headerRecord(args.headers),
    });
    if (baseUnreachable(samples)) throw new Error("base url unreachable");
    const finishedAt = new Date();
    const stats = tally(samples, plan.stages.length);
    const verdicts = judge(stats, plan.thresholds);
    const lines = [formatSummary(stats)];
    const checks = verdictLines(verdicts);
    if (checks) lines.push(checks);
    console.log(lines.join("\n"));
    if (args.json || args.html) {
      const record = buildRecord({
        title: spec.title,
        version: spec.version,
        startedAt,
        finishedAt,
        baseUrl,
        plan,
        stats,
        verdicts,
        samples,
      });
      if (args.json) await writeFile(args.json, `${JSON.stringify(record, null, 2)}\n`);
      if (args.html) await writeFile(args.html, renderReport(record));
    }
    return verdicts.some((item) => !item.pass) ? 2 : 0;
  } catch (err) {
    console.error(`api-load-probe: ${messageOf(err)}`);
    return 1;
  }
}

function baseUnreachable(samples: { status?: number; error?: string }[]): boolean {
  if (samples.length === 0) return false;
  return samples.every((sample) => {
    if (sample.status !== undefined) return false;
    return !sample.error || !/time-?out|timed out/i.test(sample.error);
  });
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
