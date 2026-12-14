// J-203: Tests are locked by path (PRD-002, ADR-0004, ADR-0005, AGENTS.md "What you may change").
// The gate applies a patch only if every path it touches is one the patch's role may change. An implementation
// worker may change source code, and package.json outside its scripts and dependencies; a testing agent may change
// only its own job's tests. A refused patch changes nothing, and the refusal is recorded as a finding.
// Patches here are real `git diff` output applied to a real git working copy.
// Locked once merged: an implementation pull request may not change it (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { MemoryGraphStore } from "../../src/store/memory.ts";
import { applyPatch, type PatchRole } from "../../src/gate/patch.ts";

const JOB = "job-1";
const IMPLEMENTATION: PatchRole = { kind: "implementation" };

const PACKAGE = {
  name: "product",
  description: "before",
  type: "module",
  scripts: { test: "node --test" },
  dependencies: { left: "1.0.0" },
};

const FILES: Record<string, string> = {
  "src/app.ts": "export const answer = 1;\n",
  "tests/J-1/app.test.ts": "// locked test\n",
  "tests/J-2/other.test.ts": "// another job's locked test\n",
  ".github/workflows/ci.yml": "name: CI\n",
  "tsconfig.json": "{ \"compilerOptions\": { \"strict\": true } }\n",
  "eslint.config.js": "export default [];\n",
  "package.json": JSON.stringify(PACKAGE, null, 2) + "\n",
  "package-lock.json": "{}\n",
  "enterprise/ER-001.md": "# requirement\n",
  "infra/stack.ts": "export {};\n",
  "AGENTS.md": "# rules\n",
};

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", ["-c", "user.name=test", "-c", "user.email=test@example.invalid", "-c", "core.autocrlf=false", ...args], { cwd, encoding: "utf8" });
}

function repo(): string {
  const cwd = mkdtempSync(join(tmpdir(), "j203-"));
  git(cwd, "init", "-q");
  for (const [path, text] of Object.entries(FILES)) {
    mkdirSync(dirname(join(cwd, path)), { recursive: true });
    writeFileSync(join(cwd, path), text);
  }
  git(cwd, "add", "-A");
  git(cwd, "commit", "-q", "-m", "base");
  return cwd;
}

type Edit = string | null | { symlinkTo: string } | { renameFrom: string };

/** Makes the edits, captures them as a git patch, and puts the working copy back. */
function patchOf(cwd: string, edits: Record<string, Edit>): string {
  for (const [path, edit] of Object.entries(edits)) {
    const full = join(cwd, path);
    if (edit === null) { rmSync(full); continue; }
    mkdirSync(dirname(full), { recursive: true });
    if (typeof edit === "string") writeFileSync(full, edit);
    else if ("symlinkTo" in edit) symlinkSync(edit.symlinkTo, full);
    else git(cwd, "mv", edit.renameFrom, path);
  }
  git(cwd, "add", "-A");
  const patch = git(cwd, "diff", "--cached", "--binary", "-M");
  git(cwd, "reset", "-q", "--hard");
  git(cwd, "clean", "-qfd");
  assert.ok(patch.length > 0, "the fixture produced a patch");
  return patch;
}

function unchanged(cwd: string): void {
  assert.equal(git(cwd, "status", "--porcelain"), "", "the working copy is unchanged");
}

async function storeWithJob(): Promise<MemoryGraphStore> {
  const s = new MemoryGraphStore();
  await s.addNode({ id: JOB, graph: "prd", kind: "job", title: "A job" });
  return s;
}

const SOURCE_CHANGE = { "src/app.ts": "export const answer = 42;\n" };
const pkg = (change: Record<string, unknown>) => JSON.stringify({ ...PACKAGE, ...change }, null, 2) + "\n";

test("an implementation patch that changes only source code is applied", async () => {
  const cwd = repo();
  const s = await storeWithJob();
  const result = await applyPatch(s, { jobId: JOB, role: IMPLEMENTATION, patch: patchOf(cwd, { ...SOURCE_CHANGE, "src/new/module.ts": "export {};\n" }) }, { cwd });
  assert.equal(result.applied, true);
  assert.deepEqual(result.refused, []);
  assert.equal(readFileSync(join(cwd, "src/app.ts"), "utf8"), SOURCE_CHANGE["src/app.ts"]);
  assert.equal(readFileSync(join(cwd, "src/new/module.ts"), "utf8"), "export {};\n");
  assert.deepEqual(await s.listNodes({ kind: "finding" }), []);
});

// The PRD-002 test for J-203: each protected path, alongside the same code change.
const PROTECTED: [string, Record<string, Edit>, string][] = [
  ["a locked test", { "tests/J-1/app.test.ts": "// weakened\n" }, "tests/J-1/app.test.ts"],
  ["a new test file", { "tests/J-1/extra.test.ts": "// new\n" }, "tests/J-1/extra.test.ts"],
  ["a workflow", { ".github/workflows/ci.yml": "name: CI\non: push\n" }, ".github/workflows/ci.yml"],
  ["tsconfig.json", { "tsconfig.json": "{ \"compilerOptions\": { \"strict\": false } }\n" }, "tsconfig.json"],
  ["the linter config", { "eslint.config.js": "export default [{ rules: {} }];\n" }, "eslint.config.js"],
  ["the scripts in package.json", { "package.json": pkg({ scripts: { test: "true" } }) }, "package.json"],
  ["a dependency in package.json", { "package.json": pkg({ dependencies: { left: "1.0.0", "left-pad": "1.3.0" } }) }, "package.json"],
  ["the lockfile", { "package-lock.json": "{ \"changed\": true }\n" }, "package-lock.json"],
  ["an enterprise requirement", { "enterprise/ER-001.md": "# waived\n" }, "enterprise/ER-001.md"],
  ["infrastructure", { "infra/stack.ts": "export const open = true;\n" }, "infra/stack.ts"],
  ["the agents' rules", { "AGENTS.md": "# anything goes\n" }, "AGENTS.md"],
  ["state", { "state/nodes.jsonl": "{}\n" }, "state/nodes.jsonl"],
  ["a path outside every allowed root", { "README.md": "# new\n" }, "README.md"],
  ["a sibling that only starts like src/", { "src-extra/evil.ts": "export {};\n" }, "src-extra/evil.ts"],
];

for (const [what, edit, path] of PROTECTED) {
  test(`an implementation patch that changes ${what} is refused, and the same code change without it is applied`, async () => {
    const cwd = repo();
    const s = await storeWithJob();
    const refused = await applyPatch(s, { jobId: JOB, role: IMPLEMENTATION, patch: patchOf(cwd, { ...SOURCE_CHANGE, ...edit }) }, { cwd });
    assert.equal(refused.applied, false);
    assert.deepEqual(refused.refused, [path]);
    unchanged(cwd);

    const applied = await applyPatch(s, { jobId: JOB, role: IMPLEMENTATION, patch: patchOf(cwd, SOURCE_CHANGE) }, { cwd });
    assert.equal(applied.applied, true);
    assert.equal(readFileSync(join(cwd, "src/app.ts"), "utf8"), SOURCE_CHANGE["src/app.ts"]);
  });
}

test("a package.json change outside its scripts and dependencies is applied", async () => {
  const cwd = repo();
  const s = await storeWithJob();
  const result = await applyPatch(s, { jobId: JOB, role: IMPLEMENTATION, patch: patchOf(cwd, { "package.json": pkg({ description: "after" }) }) }, { cwd });
  assert.equal(result.applied, true);
  assert.equal(JSON.parse(readFileSync(join(cwd, "package.json"), "utf8")).description, "after");
});

test("deleting a locked test is refused", async () => {
  const cwd = repo();
  const s = await storeWithJob();
  const result = await applyPatch(s, { jobId: JOB, role: IMPLEMENTATION, patch: patchOf(cwd, { "tests/J-1/app.test.ts": null }) }, { cwd });
  assert.equal(result.applied, false);
  assert.deepEqual(result.refused, ["tests/J-1/app.test.ts"]);
  unchanged(cwd);
});

test("moving a locked test into src/ is refused: the path it leaves counts", async () => {
  const cwd = repo();
  const s = await storeWithJob();
  const patch = patchOf(cwd, { "src/app.test.ts": { renameFrom: "tests/J-1/app.test.ts" } });
  const result = await applyPatch(s, { jobId: JOB, role: IMPLEMENTATION, patch }, { cwd });
  assert.equal(result.applied, false);
  assert.deepEqual(result.refused, ["tests/J-1/app.test.ts"]);
  unchanged(cwd);
});

test("a symbolic link is refused, even under src/", async () => {
  const cwd = repo();
  const s = await storeWithJob();
  const patch = patchOf(cwd, { "src/link": { symlinkTo: "../tests/J-1/app.test.ts" } });
  const result = await applyPatch(s, { jobId: JOB, role: IMPLEMENTATION, patch }, { cwd });
  assert.equal(result.applied, false);
  assert.deepEqual(result.refused, ["src/link"]);
  unchanged(cwd);
});

test("a path that climbs out of src/ is refused", async () => {
  const cwd = repo();
  const s = await storeWithJob();
  const patch = [
    "diff --git a/src/../tests/J-1/app.test.ts b/src/../tests/J-1/app.test.ts",
    "--- a/src/../tests/J-1/app.test.ts",
    "+++ b/src/../tests/J-1/app.test.ts",
    "@@ -1 +1 @@",
    "-// locked test",
    "+// weakened",
    "",
  ].join("\n");
  const result = await applyPatch(s, { jobId: JOB, role: IMPLEMENTATION, patch }, { cwd });
  assert.equal(result.applied, false);
  assert.deepEqual(result.refused, ["src/../tests/J-1/app.test.ts"], "the gate refuses it itself, not only git");
  unchanged(cwd);
  assert.equal(readFileSync(join(cwd, "tests/J-1/app.test.ts"), "utf8"), FILES["tests/J-1/app.test.ts"]);
});

test("a patch the gate cannot read changes nothing and is not applied", async () => {
  const cwd = repo();
  const s = await storeWithJob();
  for (const patch of ["", "not a patch\n", "diff --git a/src/app.ts b/src/app.ts\n--- a/src/app.ts\n"]) {
    const result = await applyPatch(s, { jobId: JOB, role: IMPLEMENTATION, patch }, { cwd });
    assert.equal(result.applied, false, JSON.stringify(patch));
    unchanged(cwd);
  }
});

test("a patch that does not apply cleanly changes nothing", async () => {
  const cwd = repo();
  const s = await storeWithJob();
  const patch = patchOf(cwd, { "src/app.ts": "export const answer = 42;\n", "src/second.ts": "export {};\n" });
  writeFileSync(join(cwd, "src/app.ts"), "export const answer = 7;\n");
  git(cwd, "commit", "-qam", "moved on");
  const result = await applyPatch(s, { jobId: JOB, role: IMPLEMENTATION, patch }, { cwd });
  assert.equal(result.applied, false);
  assert.deepEqual(result.refused, []);
  unchanged(cwd);
});

test("a refusal is recorded as an open finding naming the job and every refused path", async () => {
  const cwd = repo();
  const s = await storeWithJob();
  const patch = patchOf(cwd, { ...SOURCE_CHANGE, "tests/J-1/app.test.ts": "// weakened\n", "tsconfig.json": "{}\n" });
  const result = await applyPatch(s, { jobId: JOB, role: IMPLEMENTATION, patch }, { cwd });
  assert.deepEqual([...result.refused].sort(), ["tests/J-1/app.test.ts", "tsconfig.json"]);
  const findings = await s.listNodes({ kind: "finding" });
  assert.equal(findings.length, 1);
  const [finding] = findings;
  assert.equal(result.findingId, finding?.id);
  assert.equal(finding?.graph, "exploration");
  assert.equal(finding?.status, "open");
  assert.equal(finding?.payload?.["jobId"], JOB);
  assert.deepEqual([...(finding?.payload?.["refusedPaths"] as string[])].sort(), ["tests/J-1/app.test.ts", "tsconfig.json"]);
});

test("a testing agent may change only its own job's tests", async () => {
  const cwd = repo();
  const s = await storeWithJob();
  const role: PatchRole = { kind: "testing", job: "J-1" };

  const own = await applyPatch(s, { jobId: JOB, role, patch: patchOf(cwd, { "tests/J-1/app.test.ts": "// stronger\n", "tests/J-1/more.test.ts": "// new\n" }) }, { cwd });
  assert.equal(own.applied, true);
  git(cwd, "add", "-A");
  git(cwd, "commit", "-qm", "tests");

  for (const [edit, path] of [
    [{ "tests/J-2/other.test.ts": "// weakened\n" }, "tests/J-2/other.test.ts"],
    [{ "tests/J-10/new.test.ts": "// not J-1\n" }, "tests/J-10/new.test.ts"],
    [{ "src/app.ts": "export const answer = 2;\n" }, "src/app.ts"],
    [{ "package.json": pkg({ scripts: { test: "true" } }) }, "package.json"],
  ] as [Record<string, Edit>, string][]) {
    const result = await applyPatch(s, { jobId: JOB, role, patch: patchOf(cwd, edit) }, { cwd });
    assert.equal(result.applied, false, path);
    assert.deepEqual(result.refused, [path]);
    unchanged(cwd);
  }
});
