// Dependencies are verified by code before merge (PRD-003, J-305; ADR-0009; kit H4).
// A worker asks for a dependency with a request: name, exact version, and why. The gate checks it against the
// registry and the policy file, records every check, and pins the exact version itself only if all pass. A
// registry it cannot reach fails the checks that needed it. Version 1 supports npm only (ADR-0009 rule 5).
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { DependencyChange, DependencyCheck, GraphStore } from "../store/graph-store.ts";

export interface DependencyRequest {
  name: string;
  version: string;
  why: string;
}

export interface VersionInfo {
  publishedAt: Date;
  license?: string | undefined;
  hasInstallScript: boolean;
}

export interface PackageInfo {
  name: string;
  /** When the package was first published. */
  created: Date;
  versions: Record<string, VersionInfo>;
}

export interface Registry {
  /** The package's metadata, or undefined if no package has exactly this name. */
  packageInfo(name: string): Promise<PackageInfo | undefined>;
  /** Identifiers of known critical vulnerabilities affecting this exact version. */
  criticalVulnerabilities(name: string, version: string): Promise<string[]>;
}

/** The thresholds ADR-0009 puts in the protected policy file, verification/dependency-policy.json. */
export interface DependencyPolicy {
  minPackageAgeDays: number;
  minVersionAgeDays: number;
  allowedLicenses: string[];
  popularPackages: string[];
  /** Packages allowed to run install scripts, by exact name. */
  allowInstallScripts: string[];
}

export interface Verification {
  verified: boolean;
  checks: DependencyCheck[];
}

const DAY_MS = 24 * 60 * 60_000;
const EXACT = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

export function readPolicy(path: string): DependencyPolicy {
  const raw = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
  const num = (k: string): number => {
    const v = raw[k];
    if (typeof v !== "number" || !Number.isFinite(v) || v < 0) throw new Error(`${path}: ${k} must be a non-negative number`);
    return v;
  };
  const list = (k: string): string[] => {
    const v = raw[k];
    if (!Array.isArray(v) || !v.every((x) => typeof x === "string")) throw new Error(`${path}: ${k} must be a list of strings`);
    return v as string[];
  };
  return {
    minPackageAgeDays: num("minPackageAgeDays"),
    minVersionAgeDays: num("minVersionAgeDays"),
    allowedLicenses: list("allowedLicenses"),
    popularPackages: list("popularPackages"),
    allowInstallScripts: list("allowInstallScripts"),
  };
}

export async function verifyDependency(req: DependencyRequest, registry: Registry, policy: DependencyPolicy, now: Date): Promise<Verification> {
  const checks: DependencyCheck[] = [];
  const add = (check: string, passed: boolean, detail: string) => checks.push({ check, passed, detail });

  add("reason", req.why.trim() !== "", req.why.trim() === "" ? "the request gives no reason" : "a reason is given");
  add("exact-version", EXACT.test(req.version), EXACT.test(req.version) ? `${req.version} is exact` : `${req.version} is not an exact version`);
  const near = nearMiss(req.name, policy.popularPackages);
  add("name", near === undefined, near === undefined ? "not a near-miss of a popular package" : `a near-miss of ${near}`);

  let info: PackageInfo | undefined;
  let registryError: string | undefined;
  try {
    info = await registry.packageInfo(req.name);
  } catch (err) {
    registryError = `registry error: ${(err as Error).message}`;
  }
  const version = info?.versions[req.version];
  add("exists", version !== undefined,
    registryError ?? (info === undefined ? `no package named ${req.name}` : version === undefined ? `${req.name} has no version ${req.version}` : `${req.name}@${req.version} exists`));

  const ageDays = (d: Date) => (now.getTime() - d.getTime()) / DAY_MS;
  add("package-age", info !== undefined && ageDays(info.created) >= policy.minPackageAgeDays,
    info ? `package is ${Math.floor(ageDays(info.created))} days old; minimum ${policy.minPackageAgeDays}` : "unknown");
  add("version-age", version !== undefined && ageDays(version.publishedAt) >= policy.minVersionAgeDays,
    version ? `version is ${Math.floor(ageDays(version.publishedAt))} days old; minimum ${policy.minVersionAgeDays}` : "unknown");
  add("license", version?.license !== undefined && policy.allowedLicenses.includes(version.license),
    version?.license === undefined ? "no license" : `license ${version.license}`);
  add("install-script", version !== undefined && (!version.hasInstallScript || policy.allowInstallScripts.includes(req.name)),
    version === undefined ? "unknown" : version.hasInstallScript ? (policy.allowInstallScripts.includes(req.name) ? "install script allowed by policy" : "has an install script") : "no install script");

  let vulns: string[] | undefined;
  try {
    vulns = version === undefined ? undefined : await registry.criticalVulnerabilities(req.name, req.version);
  } catch (err) {
    registryError = `registry error: ${(err as Error).message}`;
  }
  add("vulnerabilities", vulns !== undefined && vulns.length === 0,
    vulns === undefined ? (registryError ?? "unknown") : vulns.length === 0 ? "no known critical vulnerability" : `critical: ${vulns.join(", ")}`);

  return { verified: checks.every((c) => c.passed), checks };
}

/**
 * The popular package `name` imitates, if any: the same after normalizing case and separators, or, for popular names
 * of five characters or more, one edit away. Shorter names (ws, got, cors) are one edit from many real packages, so
 * only the normalized match applies to them.
 */
function nearMiss(name: string, popular: readonly string[]): string | undefined {
  const norm = (s: string) => s.toLowerCase().replace(/[-_.]/g, "");
  if (popular.includes(name)) return undefined;
  for (const p of popular) {
    if (norm(name) === norm(p)) return p;
    if (p.length >= 5 && distance(name.toLowerCase(), p.toLowerCase()) <= 1) return p;
  }
  return undefined;
}

/** Optimal string alignment distance: insertions, deletions, substitutions, and adjacent transpositions. */
function distance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, d[i - 2]![j - 2]! + 1);
      d[i]![j] = v;
    }
  }
  return d[a.length]![b.length]!;
}

/**
 * The gate's handling of one dependency request: verify it, record the change with every check, and pin the exact
 * version in the project's package.json only if every check passed.
 */
export async function requestDependency(
  store: GraphStore,
  input: { jobId: string; request: DependencyRequest },
  registry: Registry,
  policy: DependencyPolicy,
  ctx: { cwd: string; now: Date },
): Promise<Verification> {
  const verification = await verifyDependency(input.request, registry, policy, ctx.now);
  const file = join(ctx.cwd, "package.json");
  const json = JSON.parse(readFileSync(file, "utf8")) as { dependencies?: Record<string, string> };
  const change: DependencyChange = {
    jobId: input.jobId,
    ecosystem: "npm",
    package: input.request.name,
    version: input.request.version,
    change: json.dependencies?.[input.request.name] === undefined ? "add" : "upgrade",
    why: input.request.why,
    verified: verification.verified,
    checks: verification.checks,
    recordedAt: ctx.now,
  };
  if (verification.verified) {
    json.dependencies = { ...json.dependencies, [input.request.name]: input.request.version };
    writeFileSync(file, JSON.stringify(json, null, 2) + "\n");
  }
  await store.recordDependencyChange(change);
  return verification;
}
