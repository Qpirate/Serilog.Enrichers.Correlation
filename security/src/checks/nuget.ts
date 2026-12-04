import { relative } from "node:path";
import type { HarnessConfig } from "../config";
import { exec, extractJson } from "../exec";
import type { CheckResult, Finding, Severity } from "../types";

interface NuGetPackage {
  id: string;
  resolvedVersion?: string;
  vulnerabilities?: { severity: string; advisoryurl: string }[];
  deprecationReasons?: string[];
  alternativePackage?: { id: string; versionRange?: string };
}

export interface NuGetReport {
  projects?: {
    path: string;
    frameworks?: {
      framework: string;
      topLevelPackages?: NuGetPackage[];
      transitivePackages?: NuGetPackage[];
    }[];
  }[];
}

const NUGET_SEVERITY: Record<string, Severity> = {
  low: "low",
  moderate: "moderate",
  high: "high",
  critical: "critical",
};

function toSeverity(raw: string): Severity {
  // An unknown severity is treated as high rather than silently passing.
  return NUGET_SEVERITY[raw.toLowerCase()] ?? "high";
}

/** Walks every project/framework/package, collapsing the same finding across target frameworks. */
function collect(
  report: NuGetReport,
  repoRoot: string,
  toFindings: (pkg: NuGetPackage, transitive: boolean) => Omit<Finding, "check" | "location">[],
): Finding[] {
  const byKey = new Map<string, Finding & { frameworks: string[] }>();

  for (const project of report.projects ?? []) {
    const location = relative(repoRoot, project.path).replaceAll("\\", "/");

    for (const fw of project.frameworks ?? []) {
      const packages = [
        ...(fw.topLevelPackages ?? []).map((p) => [p, false] as const),
        ...(fw.transitivePackages ?? []).map((p) => [p, true] as const),
      ];

      for (const [pkg, transitive] of packages) {
        for (const f of toFindings(pkg, transitive)) {
          const key = `${location}|${f.id}`;
          const existing = byKey.get(key);
          if (existing) {
            existing.frameworks.push(fw.framework);
          } else {
            byKey.set(key, { ...f, check: "nuget", location, frameworks: [fw.framework] });
          }
        }
      }
    }
  }

  return [...byKey.values()].map(({ frameworks, ...f }) => ({
    ...f,
    detail: [f.detail, `frameworks: ${frameworks.sort().join(", ")}`].filter(Boolean).join(" | "),
  }));
}

export function parseVulnerable(report: NuGetReport, repoRoot: string): Finding[] {
  return collect(report, repoRoot, (pkg, transitive) =>
    (pkg.vulnerabilities ?? []).map((v) => ({
      id: `${pkg.id}@${pkg.resolvedVersion ?? "?"} ${v.advisoryurl.split("/").pop()}`,
      severity: toSeverity(v.severity),
      message: `${transitive ? "transitive" : "direct"} package ${pkg.id} ${pkg.resolvedVersion ?? ""} has a ${v.severity} vulnerability`,
      detail: v.advisoryurl,
    })),
  );
}

export function parseDeprecated(report: NuGetReport, repoRoot: string, severity: Severity): Finding[] {
  return collect(report, repoRoot, (pkg, transitive) => {
    if (!pkg.deprecationReasons?.length) return [];
    const alt = pkg.alternativePackage ? `use ${pkg.alternativePackage.id}` : "no alternative listed";
    return [
      {
        id: `${pkg.id}@${pkg.resolvedVersion ?? "?"} deprecated`,
        severity,
        message: `${transitive ? "transitive" : "direct"} package ${pkg.id} is deprecated (${pkg.deprecationReasons.join(", ")})`,
        detail: alt,
      },
    ];
  });
}

async function listPackages(config: HarnessConfig, mode: "--vulnerable" | "--deprecated"): Promise<NuGetReport> {
  const cmd = ["dotnet", "list", config.nuget.target, "package", mode, "--format", "json"];
  if (config.nuget.includeTransitive) cmd.push("--include-transitive");

  const result = await exec(cmd, config.repoRoot);
  if (result.exitCode !== 0) {
    throw new Error(`'${cmd.join(" ")}' exited ${result.exitCode}: ${result.stderr || result.stdout}`.trim());
  }
  return extractJson(result.stdout) as NuGetReport;
}

export async function runNuGet(config: HarnessConfig): Promise<CheckResult> {
  try {
    // Sequential on purpose: both calls restore the same projects and would contend for obj/.
    const vulnerable = await listPackages(config, "--vulnerable");
    const deprecated = await listPackages(config, "--deprecated");

    return {
      check: "nuget",
      findings: [
        ...parseVulnerable(vulnerable, config.repoRoot),
        ...parseDeprecated(deprecated, config.repoRoot, config.nuget.deprecatedSeverity),
      ],
    };
  } catch (err) {
    return { check: "nuget", findings: [], error: (err as Error).message };
  }
}
