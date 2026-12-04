import { resolve } from "node:path";
import type { HarnessConfig } from "../config";
import { exec, execRaw } from "../exec";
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

/** A file to scan: its size is known up front so oversized content is never loaded. */
interface Candidate {
  path: string;
  size: number;
  /** Set when the content cannot be obtained; reported as not-scanned, never treated as clean. */
  problem?: string;
  read: () => Promise<Uint8Array>;
}

async function git(repoRoot: string, args: string[], stdin?: string): Promise<string> {
  const result = await exec(["git", ...args], repoRoot, stdin);
  if (result.exitCode !== 0) throw new Error(`git ${args[0]} failed: ${result.stderr.trim()}`);
  return result.stdout;
}

/** Tracked plus untracked-but-not-ignored files, read from disk. */
async function workingTreeCandidates(repoRoot: string): Promise<Candidate[]> {
  const paths = (await git(repoRoot, ["ls-files", "-z", "--cached", "--others", "--exclude-standard"]))
    .split("\0")
    .filter(Boolean);

  const candidates: Candidate[] = [];
  for (const path of paths) {
    const file = Bun.file(resolve(repoRoot, path));
    if (!(await file.exists())) continue; // tracked but deleted in the working tree
    candidates.push({ path, size: file.size, read: async () => new Uint8Array(await file.arrayBuffer()) });
  }
  return candidates;
}

/**
 * Parses `git cat-file --batch` output: "<sha> <type> <size>\n<content>\n" repeated, or "<sha> missing\n".
 * Fails closed: a malformed header or truncated content throws rather than dropping blobs.
 */
export function parseCatFileBatch(output: Uint8Array): Map<string, Uint8Array> {
  const blobs = new Map<string, Uint8Array>();
  const decoder = new TextDecoder();
  let i = 0;

  while (i < output.length) {
    const eol = output.indexOf(0x0a, i);
    if (eol < 0) throw new Error("git cat-file: truncated header");

    const header = decoder.decode(output.subarray(i, eol));
    const parts = header.split(" ");
    i = eol + 1;

    if (parts.length === 2 && parts[1] === "missing") continue;

    const [sha, , size] = parts;
    const length = Number(size);
    if (parts.length !== 3 || !sha || !Number.isInteger(length) || length < 0) {
      throw new Error(`git cat-file: unparseable header '${header}'`);
    }
    if (i + length > output.length) {
      throw new Error(`git cat-file: truncated content for ${sha}`);
    }

    blobs.set(sha, output.subarray(i, i + length));
    i += length + 1; // content is followed by a newline
  }

  return blobs;
}

/** Every blob in the index: exactly what the next commit will contain, regardless of unstaged edits. */
async function stagedCandidates(repoRoot: string, maxFileBytes: number): Promise<Candidate[]> {
  const entries = (await git(repoRoot, ["ls-files", "--stage", "-z"]))
    .split("\0")
    .filter(Boolean)
    .map((line) => {
      const tab = line.indexOf("\t");
      const [mode, sha] = line.slice(0, tab).split(" ");
      return { mode, sha: sha!, path: line.slice(tab + 1) };
    })
    .filter((e) => e.mode !== "160000" && e.mode !== "120000"); // submodules and symlinks hold no content

  const shas = [...new Set(entries.map((e) => e.sha))];

  // "<sha> missing" lines parse to NaN and are left out, so a sha without a size is unreadable.
  const sizes = new Map<string, number>();
  for (const line of (await git(repoRoot, ["cat-file", "--batch-check"], shas.join("\n") + "\n")).split("\n")) {
    const [sha, , size] = line.split(" ");
    const length = Number(size);
    if (sha && Number.isInteger(length) && length >= 0) sizes.set(sha, length);
  }

  const wanted = shas.filter((sha) => {
    const size = sizes.get(sha);
    return size !== undefined && size <= maxFileBytes;
  });
  const batch = await execRaw(["git", "cat-file", "--batch"], repoRoot, wanted.join("\n") + "\n");
  if (batch.exitCode !== 0) throw new Error(`git cat-file failed: ${batch.stderr.trim()}`);
  const blobs = parseCatFileBatch(batch.stdout);

  return entries.map((e): Candidate => {
    const size = sizes.get(e.sha);
    if (size === undefined) {
      return { path: e.path, size: 0, problem: `object ${e.sha} not found in git`, read: async () => new Uint8Array() };
    }

    return {
      path: e.path,
      size,
      read: async () => {
        const blob = blobs.get(e.sha);
        if (!blob) throw new Error(`git cat-file returned no content for ${e.path} (${e.sha})`);
        return blob;
      },
    };
  });
}

export async function runSecrets(config: Pick<HarnessConfig, "repoRoot" | "secrets">): Promise<CheckResult> {
  try {
    const { maxFileBytes, allowMarker, unscannedSeverity, staged } = config.secrets;
    const allow = config.secrets.allowPaths.map((g) => new Bun.Glob(g));

    const candidates = (
      staged ? await stagedCandidates(config.repoRoot, maxFileBytes) : await workingTreeCandidates(config.repoRoot)
    ).filter((c) => !allow.some((g) => g.match(c.path)));

    const findings: Finding[] = [];
    // Unscanned files are reported at a blocking severity by default: a secret in one would otherwise go unseen.
    const skipped = (path: string, reason: string) =>
      findings.push({
        check: "secrets",
        id: "not-scanned",
        severity: unscannedSeverity,
        message: `not scanned: ${reason}`,
        location: path,
      });

    for (const c of candidates) {
      if (c.problem) {
        skipped(c.path, c.problem);
        continue;
      }

      if (c.size > maxFileBytes) {
        skipped(c.path, `larger than maxFileBytes (${c.size} > ${maxFileBytes})`);
        continue;
      }

      const bytes = await c.read();
      if (isBinary(bytes)) {
        skipped(c.path, "binary (NUL byte in first 8000 bytes)");
        continue;
      }

      findings.push(...scanText(c.path, new TextDecoder().decode(bytes), allowMarker));
    }

    return { check: "secrets", findings };
  } catch (err) {
    return { check: "secrets", findings: [], error: (err as Error).message };
  }
}
