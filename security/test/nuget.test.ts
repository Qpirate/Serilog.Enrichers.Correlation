import { describe, expect, test } from "bun:test";
import { parseDeprecated, parseVulnerable, type NuGetReport } from "../src/checks/nuget";

const root = "C:/repo";
const project = (frameworks: NonNullable<NuGetReport["projects"]>[number]["frameworks"]): NuGetReport => ({ projects: [{ path: "C:/repo/src/A/A.csproj", frameworks }] });

describe("parseVulnerable", () => {
  test("collapses the same advisory across frameworks into one finding", () => {
    const pkg = {
      id: "Microsoft.AspNetCore.WebUtilities",
      resolvedVersion: "2.3.0",
      vulnerabilities: [{ severity: "Moderate", advisoryurl: "https://github.com/advisories/GHSA-6527-9fp8-r4x6" }],
    };
    const report = project([
      { framework: "net9.0", transitivePackages: [pkg] },
      { framework: "net8.0", transitivePackages: [pkg] },
    ]);

    const findings = parseVulnerable(report, root);

    expect(findings).toHaveLength(1);
    expect(findings[0]!.severity).toBe("moderate");
    expect(findings[0]!.location).toBe("src/A/A.csproj");
    expect(findings[0]!.message).toStartWith("transitive");
    expect(findings[0]!.detail).toContain("frameworks: net8.0, net9.0");
  });

  test("unknown severity fails closed as high", () => {
    const report = project([
      { framework: "net8.0", topLevelPackages: [{ id: "X", resolvedVersion: "1.0.0", vulnerabilities: [{ severity: "Weird", advisoryurl: "u/1" }] }] },
    ]);
    expect(parseVulnerable(report, root)[0]!.severity).toBe("high");
  });

  test("clean report yields nothing", () => {
    expect(parseVulnerable({ projects: [{ path: "C:/repo/a.csproj", frameworks: [] }] }, root)).toEqual([]);
    expect(parseVulnerable({}, root)).toEqual([]);
  });
});

describe("parseDeprecated", () => {
  test("uses the configured severity and names the alternative", () => {
    const report = project([
      { framework: "net8.0", topLevelPackages: [{ id: "Old", resolvedVersion: "2.0.0", deprecationReasons: ["Legacy"], alternativePackage: { id: "New" } }] },
    ]);
    const [f] = parseDeprecated(report, root, "low");
    expect(f!.severity).toBe("low");
    expect(f!.detail).toContain("use New");
  });
});
