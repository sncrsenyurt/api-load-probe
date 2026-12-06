import { readFile } from "node:fs/promises";
import { compareRecords, formatCompare, parseRunRecord, type CompareTolerances } from "./compare-runs.js";

const FLAGS = new Set(["--latency-tolerance", "--error-tolerance"]);

export class CompareHelp extends Error {
  constructor() {
    super("help");
    this.name = "CompareHelp";
  }
}

export function compareUsage(): string {
  return [
    "usage: api-load-probe compare <old.json> <new.json> [options]",
    "",
    "  --latency-tolerance <pct>   default 10%",
    "  --error-tolerance <points>  default 0.5 percentage points",
  ].join("\n");
}

export function parseCompareArgs(argv: string[]): { oldPath: string; newPath: string } & CompareTolerances {
  if (argv.includes("--help") || argv.includes("-h")) throw new CompareHelp();

  const positionals: string[] = [];
  let latencyPct = 10;
  let errorPoints = 0.5;
  const seen = new Set<string>();

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === "--") {
      positionals.push(...argv.slice(i + 1));
      break;
    }
    if (!token.startsWith("-")) {
      positionals.push(token);
      continue;
    }
    const eq = token.indexOf("=");
    const name = eq === -1 ? token : token.slice(0, eq);
    if (!FLAGS.has(name)) throw new Error(`unknown flag ${name}`);
    if (seen.has(name)) throw new Error(`${name} given more than once`);
    seen.add(name);
    const raw = eq === -1 ? argv[++i] : token.slice(eq + 1);
    if (raw === undefined || raw === "" || raw.startsWith("-")) throw new Error(`${name} needs a value`);
    if (name === "--latency-tolerance") latencyPct = parseAllowance(raw, "latency tolerance");
    else errorPoints = parseAllowance(raw, "error tolerance");
  }

  if (positionals.length !== 2) throw new Error("need two json records");
  return { oldPath: positionals[0], newPath: positionals[1], latencyPct, errorPoints };
}

export async function compareCli(argv: string[]): Promise<number> {
  let opts;
  try {
    opts = parseCompareArgs(argv);
  } catch (err) {
    if (err instanceof CompareHelp) {
      console.log(compareUsage());
      return 0;
    }
    console.error(`api-load-probe: ${publicMessage(err)}`);
    if (err instanceof Error && err.message === "need two json records") console.error(compareUsage());
    return 1;
  }

  try {
    const older = parseRunRecord(await readJson(opts.oldPath));
    const newer = parseRunRecord(await readJson(opts.newPath));
    const rows = compareRecords(older, newer, opts);
    console.log(formatCompare(rows));
    return rows.some((row) => row.verdict === "regression") ? 2 : 0;
  } catch (err) {
    console.error(`api-load-probe: ${publicMessage(err)}`);
    return 1;
  }
}

async function readJson(path: string): Promise<unknown> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch {
    throw new Error(`could not read ${path}`);
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`not json: ${path}`);
  }
}

function parseAllowance(raw: string, label: string): number {
  const text = raw.trim().replace(/%$/, "");
  if (!/^\d+(?:\.\d+)?$/.test(text)) throw new Error(`bad ${label}`);
  return Number(text);
}

function publicMessage(err: unknown): string {
  const raw = err instanceof Error && err.message ? err.message : "failed";
  return raw.split(/\r?\n/, 1)[0]?.replace(/https?:\/\/\S+/gi, "url").slice(0, 200) ?? "failed";
}
