import { resolve } from "node:path";
import type { HarnessConfig } from "../config";
import { exec } from "../exec";
import type { CheckResult, Finding, Severity } from "../types";

export interface SecretPattern {
  id: string;
  severity: Severity;
  description: string;
  regex: RegExp;
}

export const SECRET_PATTERNS: SecretPattern[] = [
  { id: "private-key", severity: "critical", description: "private key block", regex: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY(?: BLOCK)?-----/ },
  { id: "aws-access-key", severity: "critical", description: "AWS access key id", regex: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/ },
  { id: "github-token", severity: "critical", description: "GitHub token", regex: /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{60,})\b/ },
  { id: "nuget-api-key", severity: "critical", description: "NuGet API key", regex: /\boy2[a-z0-9]{43}\b/ },
  { id: "slack-token", severity: "critical", description: "Slack token", regex: /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/ },
  { id: "azure-storage-key", severity: "critical", description: "Azure storage account key", regex: /AccountKey=[A-Za-z0-9+/]{40,}={0,2}/ },
  { id: "jwt", severity: "high", description: "JSON Web Token", regex: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/ },
  { id: "connection-string-password", severity: "high", description: "password in a connection string", regex: /\b(?:password|pwd)\s*=\s*(?!\$\{|\{\{|%)[^;'"\s]{4,}/i },
  { id: "generic-secret-assignment", severity: "high", description: "hard-coded secret/key/token value", regex: /\b(?:api[_-]?key|secret|token|client[_-]?secret)["']?\s*[:=]\s*["'][A-Za-z0-9_\-+/=]{16,}["']/i },
];

/** Shows enough of a match to find it, never the whole secret. */
export function redact(value: string): string {
  return value.length <= 8 ? "****" : `${value.slice(0, 6)}…(${value.length} chars)`;
}

function isBinary(bytes: Uint8Array): boolean {
  return bytes.subarray(0, 8000).includes(0);
}

export function scanText(path: string, text: string, allowMarker: string, patterns = SECRET_PATTERNS): Finding[] {
  const findings: Finding[] = [];
  const lines = text.split(/\r?\n/);

  lines.forEach((line, i) => {
    if (allowMarker && line.includes(allowMarker)) return;
    for (const p of patterns) {
      const match = p.regex.exec(line);
      if (!match) continue;
      findings.push({
        check: "secrets",
        id: p.id,
        severity: p.severity,
        message: `possible ${p.description}`,
        location: `${path}:${i + 1}`,
        detail: redact(match[0]),
      });
    }
  });

  return findings;
}

async function trackedFiles(repoRoot: string): Promise<string[]> {
  const result = await exec(["git", "ls-files", "-z", "--cached", "--others", "--exclude-standard"], repoRoot);
  if (result.exitCode !== 0) throw new Error(`git ls-files failed: ${result.stderr.trim()}`);
  return result.stdout.split("\0").filter(Boolean);
}

export async function runSecrets(config: HarnessConfig): Promise<CheckResult> {
  try {
    const allow = config.secrets.allowPaths.map((g) => new Bun.Glob(g));
    const files = (await trackedFiles(config.repoRoot)).filter((f) => !allow.some((g) => g.match(f)));

    const findings: Finding[] = [];
    // Unscanned files are reported, never silently passed: a secret in one would otherwise go unseen.
    const skipped = (path: string, reason: string) =>
      findings.push({ check: "secrets", id: "not-scanned", severity: "low", message: `not scanned: ${reason}`, location: path });

    for (const path of files) {
      const file = Bun.file(resolve(config.repoRoot, path));
      if (!(await file.exists())) continue; // tracked but deleted in the working tree

      if (file.size > config.secrets.maxFileBytes) {
        skipped(path, `larger than maxFileBytes (${file.size} > ${config.secrets.maxFileBytes})`);
        continue;
      }

      const bytes = new Uint8Array(await file.arrayBuffer());
      if (isBinary(bytes)) {
        skipped(path, "binary (NUL byte in first 8000 bytes)");
        continue;
      }

      findings.push(...scanText(path, new TextDecoder().decode(bytes), config.secrets.allowMarker));
    }

    return { check: "secrets", findings };
  } catch (err) {
    return { check: "secrets", findings: [], error: (err as Error).message };
  }
}
