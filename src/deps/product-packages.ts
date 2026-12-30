// J-263 (ADR-0009, ER-002; kit H4): the packages a product uses, asked of npm. Those its package.json names pass every check of
// ADR-0009 point 2; every package its lockfile installs has no known critical vulnerability. Tests: tests/J-263.
import type { CheckResult, ProductFile } from "../enterprise/mandates.ts";
import { verifyDependency, type DependencyPolicy, type Registry } from "./verify.ts";

/** The registry, asked about many packages at once: "name@version: what is known" for each critical vulnerability. */
export interface PackageRegistry extends Registry { criticalAmong(packages: Readonly<Record<string, readonly string[]>>): Promise<string[]> }

const parsed = (files: readonly ProductFile[], path: string): Record<string, any> => {
  const text = files.find((f) => f.path === path)?.text;
  return text === undefined ? {} : JSON.parse(text) as Record<string, any>;
};

/** Throws when the registry cannot be asked: that is no answer, for the caller to judge. */
export async function checkProductPackages(files: readonly ProductFile[], registry: PackageRegistry, policy: DependencyPolicy, now: Date): Promise<CheckResult> {
  let pkg: Record<string, any>, lock: Record<string, any>;
  try { pkg = parsed(files, "package.json"); lock = parsed(files, "package-lock.json"); } catch { return { passed: false, detail: "package.json or package-lock.json is not JSON" }; }
  const named = Object.entries<string>({ ...pkg["optionalDependencies"], ...pkg["devDependencies"], ...pkg["dependencies"] });
  // verifyDependency makes an outage a failed check, as a request must be; here it is no answer.
  let outage: unknown;
  const watched: Registry = {
    packageInfo: (n) => registry.packageInfo(n).catch((e) => { outage ??= e; throw e; }),
    criticalVulnerabilities: async () => [], // asked for all of them at once below
  };
  const problems = (await Promise.all(named.map(async ([name, version]) =>
    (await verifyDependency({ name, version: String(version), why: "the product's package.json names it" }, watched, policy, now)).checks
      .filter((c) => !c.passed).map((c) => `${name}@${version}: ${c.detail}`)))).flat();
  if (outage !== undefined) throw outage;
  const installed: Record<string, string[]> = {};
  for (const [path, p] of Object.entries<any>(lock["packages"] ?? {})) {
    if (path === "" || typeof p?.version !== "string") continue;
    // A package under another name in node_modules says its real one.
    const name = typeof p.name === "string" ? p.name : path.slice(path.lastIndexOf("node_modules/") + "node_modules/".length);
    if (!(installed[name] ??= []).includes(p.version)) installed[name].push(p.version);
  }
  for (const [name, version] of named) if (!(installed[name] ??= []).includes(String(version))) installed[name].push(String(version));
  const count = Object.values(installed).flat().length;
  if (count > 0) problems.push(...(await registry.criticalAmong(installed)).map((v) => `critical vulnerability in ${v}`));
  return problems.length > 0 ? { passed: false, detail: problems.slice(0, 10).join("; ") }
    : { passed: true, detail: `${named.length} package(s) named and ${count} installed, checked with npm` };
}
