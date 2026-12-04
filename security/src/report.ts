import { severityRank, type CheckResult, type Finding, type Severity } from "./types";

const COLOUR: Record<Severity, string> = {
  low: "\x1b[90m",
  moderate: "\x1b[33m",
  high: "\x1b[31m",
  critical: "\x1b[1;31m",
};
const RESET = "\x1b[0m";

export interface Summary {
  failOn: Severity;
  failed: boolean;
  blocking: number;
  total: number;
  errors: { check: string; error: string }[];
  results: CheckResult[];
}

export function summarise(results: CheckResult[], failOn: Severity): Summary {
  const all = results.flatMap((r) => r.findings);
  const blocking = all.filter((f) => severityRank(f.severity) >= severityRank(failOn)).length;
  const errors = results.filter((r) => r.error).map((r) => ({ check: r.check, error: r.error! }));

  return { failOn, failed: blocking > 0 || errors.length > 0, blocking, total: all.length, errors, results };
}

function line(f: Finding, colour: boolean): string {
  const sev = f.severity.toUpperCase().padEnd(8);
  const tag = colour ? `${COLOUR[f.severity]}${sev}${RESET}` : sev;
  const where = f.location ? `  ${f.location}` : "";
  const detail = f.detail ? `\n             ${f.detail}` : "";
  return `  ${tag} [${f.id}]${where}\n             ${f.message}${detail}`;
}

export function printText(summary: Summary, colour = process.stdout.isTTY ?? false): void {
  for (const r of summary.results) {
    const status = r.error ? "ERROR" : r.findings.length ? `${r.findings.length} finding(s)` : "clean";
    console.log(`\n== ${r.check} — ${status}`);
    if (r.error) console.log(`  ${r.error}`);

    [...r.findings]
      .sort((a, b) => severityRank(b.severity) - severityRank(a.severity))
      .forEach((f) => console.log(line(f, colour)));
  }

  const verdict = summary.failed ? "FAIL" : "PASS";
  console.log(
    `\n${verdict}: ${summary.blocking} blocking (>= ${summary.failOn}) of ${summary.total} finding(s)` +
      (summary.errors.length ? `, ${summary.errors.length} check(s) errored` : ""),
  );
}
