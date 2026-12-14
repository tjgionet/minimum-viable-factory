// J-305: Dependencies are verified before merge (PRD-003, ADR-0009, kit H4).
// A worker asks for a dependency with a request: name, exact version, and why. The gate verifies it in code against
// the registry and the policy file: the package and version exist under exactly that name, the name is not a
// near-miss of a popular one, the package and version are old enough, the license is allowed, there is no known
// critical vulnerability, and there is no install script unless the policy allows it by name. Every check is
// recorded. If all pass, the gate pins the exact version itself; otherwise nothing changes.
// Locked once merged: an implementation pull request may not change it (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MemoryGraphStore } from "../../src/store/memory.ts";
import {
  requestDependency, verifyDependency, readPolicy,
  type DependencyPolicy, type PackageInfo, type Registry,
} from "../../src/deps/verify.ts";

const NOW = new Date("2026-06-01T00:00:00Z");
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 24 * 60 * 60_000);

const POLICY: DependencyPolicy = {
  minPackageAgeDays: 30,
  minVersionAgeDays: 7,
  allowedLicenses: ["MIT", "ISC", "Apache-2.0", "BSD-2-Clause", "BSD-3-Clause"],
  popularPackages: ["lodash", "express", "react", "chalk", "commander"],
  allowInstallScripts: ["esbuild"],
};

function pkg(name: string, version: string, over: Partial<PackageInfo["versions"][string]> = {}, created = daysAgo(400)): PackageInfo {
  return { name, created, versions: { [version]: { publishedAt: daysAgo(100), license: "MIT", hasInstallScript: false, ...over } } };
}

function registry(packages: PackageInfo[], vulnerable: Record<string, string[]> = {}, failing = false): Registry {
  return {
    async packageInfo(name) {
      if (failing) throw new Error("registry unreachable");
      return packages.find((p) => p.name === name);
    },
    async criticalVulnerabilities(name, version) {
      if (failing) throw new Error("registry unreachable");
      return vulnerable[`${name}@${version}`] ?? [];
    },
  };
}

const GOOD = pkg("left-pad", "1.3.0");
const request = (name = "left-pad", version = "1.3.0") => ({ name, version, why: "pad the report columns" });

function project(): string {
  const cwd = mkdtempSync(join(tmpdir(), "j305-"));
  writeFileSync(join(cwd, "package.json"), JSON.stringify({ name: "product", version: "0.1.0", dependencies: { existing: "2.0.0" } }, null, 2) + "\n");
  return cwd;
}

async function storeWithJob(): Promise<MemoryGraphStore> {
  const s = new MemoryGraphStore();
  await s.addNode({ id: "J-1", graph: "prd", kind: "job", title: "A job" });
  return s;
}

const failed = async (req: { name: string; version: string; why: string }, reg: Registry, policy = POLICY) =>
  (await verifyDependency(req, reg, policy, NOW)).checks.filter((c) => !c.passed).map((c) => c.check);

// The PRD-003 tests for J-305.
test("a request for a package that does not exist is refused", async () => {
  const v = await verifyDependency(request("left-padd-xyz"), registry([GOOD]), POLICY, NOW);
  assert.equal(v.verified, false);
  assert.ok(v.checks.some((c) => c.check === "exists" && !c.passed));
});

test("a near-miss of a popular package name is refused", async () => {
  for (const name of ["lodahs", "lodash_", "expres", "expresss", "Chalk", "comander", "re-act"]) {
    const reg = registry([pkg(name, "1.0.0")]);
    assert.ok((await failed(request(name, "1.0.0"), reg)).includes("name"), name);
  }
  assert.ok(!(await failed(request("lodash", "4.17.21"), registry([pkg("lodash", "4.17.21")]))).includes("name"), "the popular package itself");
  assert.ok(!(await failed(request("left-pad"), registry([GOOD]))).includes("name"), "an unrelated name");
});

test("a package younger than 30 days is refused, and so is a version younger than 7 days", async () => {
  assert.ok((await failed(request(), registry([pkg("left-pad", "1.3.0", {}, daysAgo(29))]))).includes("package-age"));
  assert.ok(!(await failed(request(), registry([pkg("left-pad", "1.3.0", {}, daysAgo(31))]))).includes("package-age"));
  assert.ok((await failed(request(), registry([pkg("left-pad", "1.3.0", { publishedAt: daysAgo(2) })]))).includes("version-age"));
});

// The PRD-003 test: a valid request is pinned and recorded.
test("a valid request is pinned exactly by the gate and recorded with every check", async () => {
  const cwd = project();
  const s = await storeWithJob();
  const result = await requestDependency(s, { jobId: "J-1", request: request() }, registry([GOOD]), POLICY, { cwd, now: NOW });
  assert.equal(result.verified, true);
  const json = JSON.parse(readFileSync(join(cwd, "package.json"), "utf8"));
  assert.equal(json.dependencies["left-pad"], "1.3.0", "pinned to the exact version, no range");
  assert.equal(json.dependencies["existing"], "2.0.0");
  assert.equal(json.name, "product");
  const [change, ...rest] = await s.listDependencyChanges();
  assert.equal(rest.length, 0);
  assert.equal(change?.jobId, "J-1");
  assert.equal(change?.ecosystem, "npm");
  assert.equal(change?.package, "left-pad");
  assert.equal(change?.version, "1.3.0");
  assert.equal(change?.verified, true);
  assert.deepEqual(change?.checks.map((c) => c.check).sort(),
    ["exact-version", "exists", "install-script", "license", "name", "package-age", "reason", "version-age", "vulnerabilities"]);
  assert.ok(change?.checks.every((c) => c.passed));
});

test("a refused request changes nothing, and is recorded unverified with the failing check", async () => {
  const cwd = project();
  const before = readFileSync(join(cwd, "package.json"), "utf8");
  const s = await storeWithJob();
  const result = await requestDependency(s, { jobId: "J-1", request: request("lodahs", "1.0.0") }, registry([pkg("lodahs", "1.0.0")]), POLICY, { cwd, now: NOW });
  assert.equal(result.verified, false);
  assert.equal(readFileSync(join(cwd, "package.json"), "utf8"), before);
  const [change] = await s.listDependencyChanges();
  assert.equal(change?.verified, false);
  assert.ok(change?.checks.some((c) => c.check === "name" && !c.passed));
});

test("a version range, a tag, or a version the package does not have is refused", async () => {
  for (const version of ["^1.3.0", "~1.3.0", "latest", "1.x", ">=1.0.0", "1.3"]) {
    assert.ok((await failed(request("left-pad", version), registry([GOOD]))).includes("exact-version"), version);
  }
  assert.ok((await failed(request("left-pad", "9.9.9"), registry([GOOD]))).includes("exists"), "a missing version");
});

test("a license outside the policy, or no license, is refused", async () => {
  assert.ok((await failed(request(), registry([pkg("left-pad", "1.3.0", { license: "GPL-3.0" })]))).includes("license"));
  assert.ok((await failed(request(), registry([pkg("left-pad", "1.3.0", { license: undefined })]))).includes("license"));
});

test("a version with a known critical vulnerability is refused", async () => {
  const reg = registry([GOOD], { "left-pad@1.3.0": ["GHSA-xxxx-yyyy-zzzz"] });
  assert.ok((await failed(request(), reg)).includes("vulnerabilities"));
});

test("an install script is refused unless the policy allows the package by name", async () => {
  assert.ok((await failed(request(), registry([pkg("left-pad", "1.3.0", { hasInstallScript: true })]))).includes("install-script"));
  assert.deepEqual(await failed(request("esbuild", "0.25.0"), registry([pkg("esbuild", "0.25.0", { hasInstallScript: true })])), []);
});

test("if the registry cannot be reached, the request is refused", async () => {
  const v = await verifyDependency(request(), registry([GOOD], {}, true), POLICY, NOW);
  assert.equal(v.verified, false);
});

test("if only the package lookup fails, the request is still refused, at the exists check", async () => {
  const reg: Registry = {
    async packageInfo() { throw new Error("registry unreachable"); },
    async criticalVulnerabilities() { return []; },
  };
  const v = await verifyDependency(request(), reg, POLICY, NOW);
  assert.equal(v.verified, false);
  assert.ok(v.checks.some((c) => c.check === "exists" && !c.passed && /registry/.test(c.detail)));
});

test("a request without a reason is refused", async () => {
  const v = await verifyDependency({ name: "left-pad", version: "1.3.0", why: "  " }, registry([GOOD]), POLICY, NOW);
  assert.equal(v.verified, false);
  assert.ok(v.checks.some((c) => c.check === "reason" && !c.passed));
});

const ROOT = new URL("../../", import.meta.url).pathname;

test("the policy file is in the repository, under a protected path, with the PRD's 30-day threshold", () => {
  const policy = readPolicy(join(ROOT, "verification", "dependency-policy.json"));
  assert.equal(policy.minPackageAgeDays, 30);
  assert.ok(policy.allowedLicenses.length > 0);
  assert.ok(policy.popularPackages.length > 0);
  assert.ok(!join("verification", "dependency-policy.json").startsWith("src/"), "not a path an implementation worker may change (J-203)");
});
