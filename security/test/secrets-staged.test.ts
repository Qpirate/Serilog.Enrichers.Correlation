import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseCatFileBatch, runSecrets } from "../src/checks/secrets";
import type { HarnessConfig } from "../src/config";
import { exec } from "../src/exec";

// Assembled at runtime so this file holds no literal secret.
const SECRET = ["AKIA", "ABCDEFGHIJKLMNOP"].join("");

let repo: string;

const config = (staged: boolean, maxFileBytes = 1024): Pick<HarnessConfig, "repoRoot" | "secrets"> =>
  ({
    repoRoot: repo,
    secrets: { enabled: true, maxFileBytes, allowPaths: [], allowMarker: "security:allow-secret", unscannedSeverity: "moderate", staged },
  });

const git = async (...args: string[]) => {
  const r = await exec(["git", ...args], repo);
  if (r.exitCode !== 0) throw new Error(r.stderr);
};

beforeAll(async () => {
  repo = await mkdtemp(join(tmpdir(), "harness-staged-"));
  await git("init", "-q");
  // Stage a secret, then remove it from the working copy only: the commit would still carry it.
  await Bun.write(join(repo, "app.json"), `{ "key": "${SECRET}" }\n`);
  await git("add", "app.json");
  await Bun.write(join(repo, "app.json"), `{ "key": "" }\n`);
  // A staged file over the size limit must be reported, not silently skipped.
  await Bun.write(join(repo, "big.txt"), "x".repeat(2048));
  await git("add", "big.txt");
});

afterAll(async () => {
  await rm(repo, { recursive: true, force: true });
});

describe("runSecrets", () => {
  test("--staged finds a secret that only exists in the index", async () => {
    const result = await runSecrets(config(true));
    expect(result.error).toBeUndefined();
    expect(result.findings.find((f) => f.id === "aws-access-key")?.location).toBe("app.json:1");
  });

  test("working-tree mode does not see the staged-only secret", async () => {
    const result = await runSecrets(config(false));
    expect(result.findings.some((f) => f.id === "aws-access-key")).toBe(false);
  });

  test("oversized staged files are reported at the configured blocking severity", async () => {
    const result = await runSecrets(config(true));
    const skipped = result.findings.find((f) => f.id === "not-scanned");
    expect(skipped?.location).toBe("big.txt");
    expect(skipped?.severity).toBe("moderate");
  });
});

test("parseCatFileBatch handles content with newlines and missing objects", () => {
  const raw = new TextEncoder().encode("aaa blob 5\nab\ncd\nbbb missing\nccc blob 0\n\n");
  const blobs = parseCatFileBatch(raw);
  expect(new TextDecoder().decode(blobs.get("aaa"))).toBe("ab\ncd");
  expect(blobs.has("bbb")).toBe(false);
  expect(blobs.get("ccc")?.length).toBe(0);
});

test.each([
  ["truncated header", "aaa blob 5"],
  ["unparseable header", "aaa blob five\nhello\n"],
  ["truncated content", "aaa blob 50\nshort\n"],
])("parseCatFileBatch fails closed on %s", (_, raw) => {
  expect(() => parseCatFileBatch(new TextEncoder().encode(raw))).toThrow(/git cat-file/);
});
