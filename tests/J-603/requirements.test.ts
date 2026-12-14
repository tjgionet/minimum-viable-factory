// J-603: Three requirements ship with version 1 (PRD-006, ADR-0016 rule 4).
// ER-001, ER-002 and ER-003 live in enterprise/ with an owner, a statement, and their own locked tests, which the
// test command runs. The gate's enforcement records each inherited requirement's result as evidence, so the proof
// query (J-201, J-602) keeps a job unproven while any of them fails.
// Locked once merged: an implementation pull request may not change it (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MemoryGraphStore } from "../../src/store/memory.ts";
import { attachRequirements, loadRequirements, readRequirements } from "../../src/enterprise/requirements.ts";
import { enforceRequirements } from "../../src/gate/enforce.ts";
import { provenJobIds } from "../../src/proof/proven.ts";

const ROOT = new URL("../../", import.meta.url).pathname;
const ENTERPRISE = join(ROOT, "enterprise");
const NOW = new Date("2026-06-01T12:00:00Z");
const CTX = { commit: "c".repeat(40), runLink: "https://github.com/tjgionet/minimum-viable-factory/actions/runs/1", now: NOW };

test("ER-001, ER-002 and ER-003 are in force in enterprise/, each with an owner, a statement, and its own tests", () => {
  const byId = new Map(readRequirements(ENTERPRISE).map((r) => [r.id, r]));
  for (const id of ["ER-001", "ER-002", "ER-003"]) {
    const r = byId.get(id);
    assert.ok(r, `${id} exists`);
    assert.equal(r.status, "in-force", id);
    assert.equal(r.scope, "every-job", id);
    assert.ok(r.owner.trim() !== "" && r.statement.length > 40, id);
    assert.ok(readdirSync(join(ENTERPRISE, id)).some((f) => f.endsWith(".test.ts")), `${id} has its own tests`);
  }
  assert.ok(existsSync(join(ENTERPRISE, "ER-003", "public-entrypoints.json")));
});

test("the test command runs the requirements' own tests", () => {
  const scripts = (JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as { scripts: Record<string, string> }).scripts;
  assert.match(scripts["test"] ?? "", /enterprise\/\*\*\/\*\.test\.ts/);
});

async function jobWithOwnTestPassing() {
  const s = new MemoryGraphStore();
  await loadRequirements(s, ENTERPRISE);
  await s.addNode({ id: "J-1", graph: "prd", kind: "job", title: "A job" });
  await s.addNode({ id: "J-1-own", graph: "exploration", kind: "test", title: "own" });
  await s.addEdge({ src: "J-1-own", dst: "J-1", kind: "proves" });
  await s.recordEvidence({ testNode: "J-1-own", checkType: "integration", passed: true, runAt: NOW });
  await attachRequirements(s);
  return s;
}

const CLEAN_PATCH = "diff --git a/src/a.ts b/src/a.ts\nnew file mode 100644\n--- /dev/null\n+++ b/src/a.ts\n@@ -0,0 +1 @@\n+export const a = 1;\n";

test("a job is unproven until the gate enforces its inherited requirements, and proven once all three pass", async () => {
  const s = await jobWithOwnTestPassing();
  assert.deepEqual(await provenJobIds(s, ["integration"], NOW), [], "inherited, not yet enforced");
  const results = await enforceRequirements(s, { jobId: "J-1", patch: CLEAN_PATCH }, CTX);
  assert.deepEqual(Object.fromEntries(Object.entries(results).map(([k, v]) => [k, v.passed])), { "ER-001": true, "ER-002": true, "ER-003": true });
  assert.deepEqual(await provenJobIds(s, ["integration"], NOW), ["J-1"]);
});

test("a failing requirement keeps the job unproven, and is recorded as a finding against it", async () => {
  const s = await jobWithOwnTestPassing();
  await s.recordDependencyChange({
    jobId: "J-1", ecosystem: "npm", package: "lodahs", version: "1.0.0", change: "add", why: "x",
    verified: false, checks: [], recordedAt: NOW,
  });
  const infra = mkdtempSync(join(tmpdir(), "j603-"));
  writeFileSync(join(infra, "main.tf"), "resource \"aws_s3_bucket\" \"b\" {}\n");
  const results = await enforceRequirements(s, { jobId: "J-1", patch: CLEAN_PATCH, infraDir: infra }, CTX);
  assert.equal(results["ER-001"]?.passed, true);
  assert.equal(results["ER-002"]?.passed, false);
  assert.equal(results["ER-003"]?.passed, false);
  assert.deepEqual(await provenJobIds(s, ["integration"], NOW), []);
  const against = (await s.listNodes({ kind: "finding" })).map((f) => f.payload?.["requirementId"]).sort();
  assert.deepEqual(against, ["ER-002", "ER-003"]);
});

test("an in-force requirement with no check built fails enforcement: it is never skipped", async () => {
  const dir = mkdtempSync(join(tmpdir(), "j603-er-"));
  mkdirSync(join(dir, "ER-099"));
  writeFileSync(join(dir, "ER-099", "requirement.json"), JSON.stringify({
    id: "ER-099", title: "A new requirement", owner: "privacy", scope: "every-job", status: "in-force", statement: "Something new must hold.",
  }));
  const s = new MemoryGraphStore();
  await loadRequirements(s, dir);
  await s.addNode({ id: "J-1", graph: "prd", kind: "job", title: "A job" });
  await attachRequirements(s);
  const results = await enforceRequirements(s, { jobId: "J-1", patch: CLEAN_PATCH }, CTX);
  assert.equal(results["ER-099"]?.passed, false);
});

test("enforcement records evidence only for requirements the job inherits", async () => {
  const s = new MemoryGraphStore();
  await s.addNode({ id: "J-1", graph: "prd", kind: "job", title: "A job with nothing inherited" });
  const results = await enforceRequirements(s, { jobId: "J-1", patch: CLEAN_PATCH }, CTX);
  assert.deepEqual(results, {});
});
