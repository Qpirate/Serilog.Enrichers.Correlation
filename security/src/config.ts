import { dirname, resolve } from "node:path";
import { isSeverity, type Severity } from "./types";

export interface HarnessConfig {
  repoRoot: string;
  failOn: Severity;
  nuget: {
    enabled: boolean;
    target: string;
    includeTransitive: boolean;
    deprecatedSeverity: Severity;
  };
  rules: {
    enabled: boolean;
    sgConfig: string;
    paths: string[];
  };
  secrets: {
    enabled: boolean;
    maxFileBytes: number;
    allowPaths: string[];
    allowMarker: string;
    unscannedSeverity: Severity;
    /** Runtime only (--staged): scan the git index instead of the working tree. */
    staged: boolean;
  };
}

function requireSeverity(value: unknown, field: string): Severity {
  if (!isSeverity(value)) {
    throw new Error(`config: '${field}' must be one of low | moderate | high | critical, got '${String(value)}'`);
  }
  return value;
}

type FieldType = "string" | "boolean" | "number" | "string[]";

const SHAPE: Record<string, FieldType> = {
  repoRoot: "string",
  failOn: "string",
  "nuget.enabled": "boolean",
  "nuget.target": "string",
  "nuget.includeTransitive": "boolean",
  "nuget.deprecatedSeverity": "string",
  "rules.enabled": "boolean",
  "rules.sgConfig": "string",
  "rules.paths": "string[]",
  "secrets.enabled": "boolean",
  "secrets.maxFileBytes": "number",
  "secrets.allowPaths": "string[]",
  "secrets.allowMarker": "string",
  "secrets.unscannedSeverity": "string",
};

function matches(value: unknown, type: FieldType): boolean {
  return type === "string[]"
    ? Array.isArray(value) && value.every((v) => typeof v === "string")
    : typeof value === type;
}

/** Fails with the offending field name instead of a TypeError deep inside a check. */
export function validateShape(raw: unknown): HarnessConfig {
  const problems = Object.entries(SHAPE).flatMap(([path, type]) => {
    const value = path.split(".").reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], raw);
    return matches(value, type) ? [] : [`'${path}' must be ${type}`];
  });

  if (problems.length) throw new Error(`config: ${problems.join("; ")}`);
  return raw as HarnessConfig;
}

/** Loads the config and resolves every path against the config file's folder. */
export async function loadConfig(configPath: string): Promise<HarnessConfig> {
  const file = Bun.file(configPath);
  if (!(await file.exists())) {
    throw new Error(`config: '${configPath}' not found`);
  }

  const raw = validateShape(await file.json());
  const base = dirname(resolve(configPath));
  const at = (p: string) => resolve(base, p);

  return {
    repoRoot: at(raw.repoRoot),
    failOn: requireSeverity(raw.failOn, "failOn"),
    nuget: {
      ...raw.nuget,
      target: at(raw.nuget.target),
      deprecatedSeverity: requireSeverity(raw.nuget.deprecatedSeverity, "nuget.deprecatedSeverity"),
    },
    rules: {
      ...raw.rules,
      sgConfig: at(raw.rules.sgConfig),
      paths: raw.rules.paths.map(at),
    },
    secrets: {
      ...raw.secrets,
      unscannedSeverity: requireSeverity(raw.secrets.unscannedSeverity, "secrets.unscannedSeverity"),
      staged: false,
    },
  };
}
