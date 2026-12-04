import { expect, test } from "bun:test";
import { parseAstGrep } from "../src/checks/rules";

test("maps ast-grep severities and converts lines to 1-based", () => {
  const findings = parseAstGrep(
    [
      { file: "../src/A.cs", ruleId: "r1", severity: "error", message: "m", text: "x.Wait();\nmore", range: { start: { line: 9, column: 2 } } },
      { file: "../src/B.cs", ruleId: "r2", severity: "hint", message: "m", text: "y", range: { start: { line: 0, column: 0 } } },
    ],
    "C:/repo",
    "C:/repo/security",
  );

  expect(findings.map((f) => f.severity)).toEqual(["high", "low"]);
  expect(findings[0]!.location).toBe("src/A.cs:10");
  expect(findings[0]!.detail).toBe("x.Wait();");
});
