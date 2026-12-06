export type Header = {
  name: string;
  value: string;
};

export type ProbeArgs = {
  spec: string;
  baseUrl?: string;
  duration?: string;
  rate?: number;
  concurrency?: number;
  ramp?: string;
  thresholds: string[];
  ops: string[];
  methods: string[];
  paths: string[];
  only: string[];
  skip: string[];
  headers: Header[];
  out?: string;
  json?: string;
  html?: string;
  dryRun: boolean;
};

export class HelpRequested extends Error {
  constructor() {
    super("help");
    this.name = "HelpRequested";
  }
}

export class UsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UsageError";
  }
}

const FLAGS = new Set([
  "--base-url",
  "--duration",
  "--rate",
  "--concurrency",
  "--ramp",
  "--threshold",
  "--op",
  "--method",
  "--path",
  "--only",
  "--skip",
  "--header",
  "--out",
  "--json",
  "--html",
]);

export function usage(): string {
  return [
    "usage: api-load-probe <spec> [options]",
    "",
    "  <spec>                 OpenAPI 3 file or url",
    "  --base-url <url>       override the spec server",
    "  --duration <time>      30s, 2m, 500ms",
    "  --rate <n>             flat requests per second",
    "  --concurrency <n>      flat in-flight requests",
    "  --ramp <stages>        concurrency stages, e.g. 10:30s,50:60s",
    "  --threshold <checks>   p95<300ms or getUser:p95<200ms  (repeatable)",
    "  --only <ops>           id or \"METHOD /path\", comma-separated",
    "  --skip <ops>           drop those operations (repeatable)",
    "  --op <operationId>     only this operation (repeatable)",
    "  --method <verb>        only this method (repeatable)",
    "  --path <path>          only this path (repeatable)",
    "  --header <name:value>  extra header (repeatable)",
    "  --out <file>           report path, saved later",
    "  --json <file>          write a json record of the run",
    "  --html <file>          write a single-file html report",
    "  --dry-run              print the plan and send nothing",
    "",
    "--rate and --concurrency each need --duration.",
    "--ramp is a concurrency ramp and stands on its own.",
    "",
    "api-load-probe compare <old.json> <new.json>",
  ].join("\n");
}

export function parseArgs(argv: string[]): ProbeArgs {
  if (argv.includes("--help") || argv.includes("-h")) throw new HelpRequested();
  if (argv.length === 0) throw new UsageError("missing spec path or url");

  const positionals: string[] = [];
  const bag = new Map<string, string[]>();
  let dryRun = false;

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
    if (name === "--dry-run") {
      if (eq !== -1) throw new UsageError("--dry-run does not take a value");
      dryRun = true;
      continue;
    }
    if (!FLAGS.has(name)) throw new UsageError(`unknown flag ${name}`);

    let value: string;
    if (eq === -1) {
      const next = argv[i + 1];
      if (next === undefined || next.startsWith("-")) {
        throw new UsageError(`${name} needs a value`);
      }
      value = next;
      i++;
    } else {
      value = token.slice(eq + 1);
      if (value === "") throw new UsageError(`${name} needs a value`);
    }

    const list = bag.get(name) ?? [];
    list.push(value);
    bag.set(name, list);
  }

  if (positionals.length === 0) throw new UsageError("missing spec path or url");
  if (positionals.length > 1) throw new UsageError("expected one spec path or url");

  const spec = positionals[0].trim();
  if (!spec) throw new UsageError("missing spec path or url");

  const once = (name: string): string | undefined => {
    const list = bag.get(name);
    if (!list) return undefined;
    if (list.length > 1) throw new UsageError(`${name} given more than once`);
    return list[0];
  };

  const baseUrlRaw = once("--base-url");
  const outRaw = once("--out");
  const jsonRaw = once("--json");
  const htmlRaw = once("--html");

  return {
    spec,
    baseUrl: baseUrlRaw === undefined ? undefined : checkBaseUrl(baseUrlRaw),
    duration: once("--duration"),
    rate: countFlag("--rate", once("--rate")),
    concurrency: countFlag("--concurrency", once("--concurrency")),
    ramp: once("--ramp"),
    thresholds: bag.get("--threshold") ?? [],
    ops: trimList(bag.get("--op")),
    methods: trimList(bag.get("--method")),
    paths: trimList(bag.get("--path")),
    only: trimList(bag.get("--only")),
    skip: trimList(bag.get("--skip")),
    headers: (bag.get("--header") ?? []).map(parseHeader),
    out: outRaw === undefined ? undefined : checkOut("--out", outRaw),
    json: jsonRaw === undefined ? undefined : checkOut("--json", jsonRaw),
    html: htmlRaw === undefined ? undefined : checkOut("--html", htmlRaw),
    dryRun,
  };
}

function trimList(list: string[] | undefined): string[] {
  if (!list) return [];
  return list.map((item) => {
    const trimmed = item.trim();
    if (!trimmed) throw new UsageError("empty filter value");
    return trimmed;
  });
}

function countFlag(flag: string, raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined;
  if (!/^[1-9]\d*$/.test(raw)) throw new UsageError(`${flag} needs a positive integer`);
  const n = Number(raw);
  if (!Number.isSafeInteger(n)) throw new UsageError(`${flag} is too large`);
  return n;
}

function checkBaseUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new UsageError("--base-url is not a url");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new UsageError("--base-url must be http or https");
  }
  return raw;
}

function checkOut(flag: string, raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed || /[\r\n]/.test(trimmed)) throw new UsageError(`${flag} needs a file path`);
  return trimmed;
}

function parseHeader(raw: string): Header {
  const idx = raw.indexOf(":");
  if (idx <= 0) throw new UsageError("header needs a name and a value, split by ':'");
  const name = raw.slice(0, idx).trim();
  const value = raw.slice(idx + 1).trim();
  if (!name || /[\r\n]/.test(name) || /[\r\n]/.test(value)) {
    throw new UsageError("bad header");
  }
  return { name, value };
}
