export const SEVERITIES = ["low", "moderate", "high", "critical"] as const;
export type Severity = (typeof SEVERITIES)[number];

export type CheckName = "nuget" | "rules" | "secrets";

export interface Finding {
  check: CheckName;
  id: string;
  severity: Severity;
  message: string;
  location?: string;
  detail?: string;
}

export interface CheckResult {
  check: CheckName;
  findings: Finding[];
  /** Set when the check itself could not run. A broken check fails the harness. */
  error?: string;
}

export function severityRank(severity: Severity): number {
  return SEVERITIES.indexOf(severity);
}

export function isSeverity(value: unknown): value is Severity {
  return typeof value === "string" && (SEVERITIES as readonly string[]).includes(value);
}
