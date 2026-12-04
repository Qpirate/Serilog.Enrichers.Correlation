import { describe, expect, test } from "bun:test";
import { redact, scanText } from "../src/checks/secrets";

// Fixtures are assembled at runtime so this file never contains a literal secret
// and the harness does not flag its own tests.
const j = (...parts: string[]) => parts.join("");
const MARKER = "security:allow-secret";

describe("scanText", () => {
  test.each([
    ["private-key", j("-----BEGIN ", "RSA PRIVATE KEY-----")],
    ["aws-access-key", j("AKIA", "ABCDEFGHIJKLMNOP")],
    ["github-token", j("ghp_", "a".repeat(36))],
    ["nuget-api-key", j("oy2", "a".repeat(43))],
    ["azure-storage-key", j("AccountKey=", "A".repeat(86), "==")],
    ["connection-string-password", j("Server=db;Pass", "word=hunter22;")],
    ["generic-secret-assignment", j('"api', 'Key": "', "Z".repeat(24), '"')],
  ])("detects %s", (id, line) => {
    const findings = scanText("f.txt", `ok\n${line}\n`, MARKER);
    expect(findings.map((f) => f.id)).toContain(id);
    expect(findings.find((f) => f.id === id)!.location).toBe("f.txt:2");
  });

  test("never echoes the full secret", () => {
    const secret = j("ghp_", "b".repeat(36));
    const [f] = scanText("f", secret, MARKER);
    expect(f!.detail).not.toContain(secret);
  });

  test("allow marker suppresses a line", () => {
    expect(scanText("f", j("AKIA", "ABCDEFGHIJKLMNOP"), MARKER).length).toBe(1);
    expect(scanText("f", `${j("AKIA", "ABCDEFGHIJKLMNOP")} // ${MARKER}`, MARKER)).toEqual([]);
  });

  test("ignores placeholders and ordinary code", () => {
    const text = ["Password=${DB_PASSWORD}", "string headerKey = \"x-correlation-id\";", "var token = GetToken();"].join("\n");
    expect(scanText("f", text, MARKER)).toEqual([]);
  });
});

test("redact keeps a short prefix only", () => {
  expect(redact("short")).toBe("****");
  expect(redact("abcdefghijklmnop")).toBe("abcdef…(16 chars)");
});
