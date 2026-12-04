import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { runNuGet } from "./checks/nuget";
import { runRules } from "./checks/rules";
import { runSecrets } from "./checks/secrets";
import { loadConfig, type HarnessConfig } from "./config";
import { printText, summarise } from "./report";
import { isSeverity, type CheckName, type CheckResult } from "./types";

const CHECKS: Record<CheckName, (c: HarnessConfig) => Promise<CheckResult>> = {
  nuget: runNuGet,
  rules: runRules,
  secrets: runSecrets,
};

const { values } = parseArgs({
  args: Bun.argv.slice(2),
  options: {
    config: { type: "string", default: fileURLToPath(new URL("../harness.config.json", import.meta.url)) },
    only: { type: "string" },
    "fail-on": { type: "string" },
    json: { type: "boolean", default: false },
    staged: { type: "boolean", default: false },
  },
});

const config = await loadConfig(values.config!);

if (values["fail-on"]) {
  if (!isSeverity(values["fail-on"])) throw new Error(`--fail-on must be low | moderate | high | critical`);
  config.failOn = values["fail-on"];
}

// --staged: the secret scan reads the git index (what will be committed), not the working tree.
config.secrets.staged = values.staged!;

const requested = (values.only?.split(",").map((s) => s.trim()) ?? Object.keys(CHECKS)) as CheckName[];
const unknown = requested.filter((n) => !(n in CHECKS));
if (unknown.length) throw new Error(`--only: unknown check(s) ${unknown.join(", ")}`);

const enabled = requested.filter((n) => config[n].enabled);
const results = await Promise.all(enabled.map((n) => CHECKS[n](config)));
const summary = summarise(results, config.failOn);

if (values.json) {
  console.log(JSON.stringify(summary, null, 2));
} else {
  printText(summary);
}

process.exit(summary.failed ? 1 : 0);
