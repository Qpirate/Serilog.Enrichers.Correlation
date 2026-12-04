import { dirname, relative, resolve } from "node:path";
import type { HarnessConfig } from "../config";
import { exec, extractJson } from "../exec";
import type { CheckResult, Finding, Severity } from "../types";

interface AstGrepMatch {
  file: string;
  ruleId: string;
  severity: string;
  message: string;
  note?: string | null;
  text: string;
  range: { start: { line: number; column: number } };
}

const AST_GREP_SEVERITY: Record<string, Severity> = {
  hint: "low",
  info: "low",
  warning: "moderate",
  error: "high",
};

export function parseAstGrep(matches: AstGrepMatch[], repoRoot: string, cwd: string): Finding[] {
  return matches.map((m) => ({
    check: "rules",
    id: m.ruleId,
    severity: AST_GREP_SEVERITY[m.severity] ?? "high",
    message: m.message,
    // ast-grep reports 0-based lines; editors and humans want 1-based.
    location: `${relative(repoRoot, resolve(cwd, m.file)).replaceAll("\\", "/")}:${m.range.start.line + 1}`,
    detail: m.text.split("\n")[0]?.trim(),
  }));
}

export async function runRules(config: HarnessConfig): Promise<CheckResult> {
  const cwd = dirname(config.rules.sgConfig);
  const cmd = ["ast-grep", "scan", "--config", config.rules.sgConfig, "--json=compact", ...config.rules.paths];

  try {
    const result = await exec(cmd, cwd);

    // ast-grep exits non-zero when an error-severity rule matches, so the exit code alone
    // is not a failure. Empty stdout with stderr output is.
    if (!result.stdout.trim()) {
      if (result.exitCode !== 0) throw new Error(result.stderr.trim() || `ast-grep exited ${result.exitCode}`);
      return { check: "rules", findings: [] };
    }

    const matches = extractJson(result.stdout, "[") as AstGrepMatch[];
    return { check: "rules", findings: parseAstGrep(matches, config.repoRoot, cwd) };
  } catch (err) {
    const message = (err as Error).message;
    const hint = /ENOENT|not found|cannot find/i.test(message) ? " (run 'bun install' in security/)" : "";
    return { check: "rules", findings: [], error: `${message}${hint}` };
  }
}
