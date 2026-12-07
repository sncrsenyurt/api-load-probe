import { readFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const plan = JSON.parse(await readFile(join(here, "plan.json"), "utf8"));
const args = [
  join(here, "..", "dist", "main.js"),
  join(here, "openapi.yaml"),
  "--base-url",
  plan.baseUrl,
  "--ramp",
  plan.ramp,
  ...plan.thresholds.flatMap((check) => ["--threshold", check]),
  ...process.argv.slice(2),
];

const child = spawn(process.execPath, args, { stdio: "inherit" });
child.on("exit", (code, signal) => {
  if (signal) process.exit(1);
  process.exit(code ?? 1);
});
