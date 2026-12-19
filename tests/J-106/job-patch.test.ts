// J-106 slice: what a job's patch may change in its product repository (AGENTS.md "What you may change"; ADR-0004,
// ADR-0005, ADR-0022). The testing agent writes only tests/<job>/. The implementation worker writes only under the
// job's anchors, and never tests/, .github/ or another .git* path, graph.md, prd/, package.json, lockfiles, .npmrc or
// node_modules/, whatever the anchors say. A patch is whole files, in a granted product repository, never this one.
// Locked once merged: an implementation pull request may not change it (ADR-0005).
//
// The implementation is src/build-job/job-patch.ts. It exports:
//   allowedPath(path, stage, job, anchors) -> boolean            stage is "tests" or "implementation"
//   checkJobPatch(patch, { factoryRepository, granted, anchors }) -> { ok: true } | { ok: false, reason, detail }
//   JOB_PATCH_REFUSALS, jobBranch(patch, digest), encodeJobPatch(patch), decodeJobPatch(text) -> JobPatch
//   JobPatch = { repository, job, stage, baseSha, title, files: { path, content }[] }
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  allowedPath, checkJobPatch, decodeJobPatch, encodeJobPatch, jobBranch, JOB_PATCH_REFUSALS, type JobPatch,
} from "../../src/build-job/job-patch.ts";
import { BASE, FACTORY, PRODUCT } from "./fixture.ts";

const ANCHORS = ["index.html", "src/"];
const ctx = { factoryRepository: FACTORY, granted: [PRODUCT], anchors: ANCHORS };
const digest = (s: string) => createHash("sha256").update(s).digest("hex");

function patch(o: Partial<JobPatch> = {}): JobPatch {
  return {
    repository: PRODUCT, job: "J-1", stage: "implementation", baseSha: BASE, title: "J-1: implementation",
    files: [{ path: "src/main.ts", content: "export const ready = true;\n" }, { path: "index.html", content: "<!doctype html>\n" }],
    ...o,
  };
}

test("the testing agent may write only under its own job's tests folder", () => {
  for (const p of ["tests/J-1/scaffold.test.ts", "tests/J-1/helpers/dom.ts"]) assert.equal(allowedPath(p, "tests", "J-1", ANCHORS), true, p);
  for (const p of [
    "tests/J-2/scaffold.test.ts", "tests/J-10/a.test.ts", "tests/J-1", "tests/scaffold.test.ts", "src/main.ts", "index.html",
    "tests/J-1/../J-2/a.test.ts", "tests/J-1/./a.test.ts", "tests/J-1//a.test.ts", "/tests/J-1/a.test.ts", "tests/J-1/.hidden.test.ts",
    ".github/workflows/ci.yml", "package.json", "graph.md",
  ]) assert.equal(allowedPath(p, "tests", "J-1", ANCHORS), false, p);
  assert.equal(allowedPath("tests/x/a.test.ts", "tests", "x", ANCHORS), false, "the job must be a job ID");
});

test("the implementation worker may write only under the job's anchors", () => {
  for (const p of ["index.html", "src/main.ts", "src/styles/app.css", "src/a/b/c.ts"]) assert.equal(allowedPath(p, "implementation", "J-1", ANCHORS), true, p);
  for (const p of ["README.md", "index.htm", "index.html/x", "srcx/main.ts", "src", "lib/main.ts", "src/../README.md", "src/./main.ts", "/src/main.ts", "src//main.ts", "src/"]) {
    assert.equal(allowedPath(p, "implementation", "J-1", ANCHORS), false, p);
  }
});

test("tests, CI, the graph, PRDs and package files are never the implementation's, whatever the anchors say", () => {
  const wide = ["tests/", ".github/", "graph.md", "prd/", "package.json", "src/", "./", "/", ""];
  for (const p of [
    "tests/J-1/scaffold.test.ts", "tests/J-2/a.test.ts", ".github/workflows/ci.yml", "src/.github/x.yml", "src/.gitattributes",
    ".gitmodules", "graph.md", "prd/PRD-001-x.md", "package.json", "src/package.json", "package-lock.json", "src/npm-shrinkwrap.json",
    "yarn.lock", "pnpm-lock.yaml", "src/.npmrc", "src/node_modules/x/index.js", "node_modules/x.js", "README.md",
  ]) assert.equal(allowedPath(p, "implementation", "J-1", wide), false, p);
  assert.equal(allowedPath("src/main.ts", "implementation", "J-1", wide), true);
});

test("a patch within its stage's paths, in a granted product repository, passes", () => {
  assert.deepEqual(checkJobPatch(patch(), ctx), { ok: true });
  assert.deepEqual(checkJobPatch(patch({ stage: "tests", files: [{ path: "tests/J-1/scaffold.test.ts", content: "x" }] }), ctx), { ok: true });
});

test("a patch outside its paths, for this factory, an ungranted repository, or malformed, is refused with the reason", () => {
  const cases: [JobPatch, string][] = [
    [patch({ repository: FACTORY }), JOB_PATCH_REFUSALS.factoryRepository],
    [patch({ repository: "TJGionet/Minimum-Viable-Factory" }), JOB_PATCH_REFUSALS.factoryRepository],
    [patch({ repository: "tjgionet/other" }), JOB_PATCH_REFUSALS.notGranted],
    [patch({ files: [{ path: "tests/J-1/a.test.ts", content: "x" }] }), JOB_PATCH_REFUSALS.pathNotAllowed],
    [patch({ files: [{ path: "src/main.ts", content: "x" }, { path: "package.json", content: "{}" }] }), JOB_PATCH_REFUSALS.pathNotAllowed],
    [patch({ files: [{ path: "README.md", content: "x" }] }), JOB_PATCH_REFUSALS.pathNotAllowed],
    [patch({ stage: "tests", files: [{ path: "src/main.ts", content: "x" }] }), JOB_PATCH_REFUSALS.pathNotAllowed],
    [patch({ stage: "tests", files: [{ path: "tests/J-2/a.test.ts", content: "x" }] }), JOB_PATCH_REFUSALS.pathNotAllowed],
    [patch({ stage: "tests", files: [{ path: "tests/J-1/helper.ts", content: "x" }] }), JOB_PATCH_REFUSALS.noTestFile],
    [patch({ files: [] }), JOB_PATCH_REFUSALS.badPatch],
    [patch({ files: Array.from({ length: 41 }, (_, i) => ({ path: `src/f${i}.ts`, content: "" })) }), JOB_PATCH_REFUSALS.badPatch],
    [patch({ files: [{ path: "src/a.ts", content: "x" }, { path: "src/a.ts", content: "y" }] }), JOB_PATCH_REFUSALS.badPatch],
    [patch({ files: [{ path: "src/a.ts", content: "x".repeat(128 * 1024 + 1) }] }), JOB_PATCH_REFUSALS.badPatch],
    [patch({ files: [0, 1, 2, 3].map((i) => ({ path: `src/f${i}.ts`, content: "x".repeat(100 * 1024) })) }), JOB_PATCH_REFUSALS.badPatch],
    [patch({ baseSha: "main" }), JOB_PATCH_REFUSALS.badPatch],
    [patch({ job: "J-1/../J-2" }), JOB_PATCH_REFUSALS.badPatch],
    [patch({ stage: "review" as any }), JOB_PATCH_REFUSALS.badPatch],
  ];
  for (const [p, reason] of cases) {
    const r = checkJobPatch(p, ctx);
    assert.equal(r.ok, false, JSON.stringify(p.files.map((f) => f.path)));
    assert.equal((r as any).reason, reason, `${(r as any).detail}`);
    assert.ok((r as any).detail.length > 0);
  }
});

test("one patch is one branch, named for its job and stage", () => {
  const b = jobBranch(patch(), digest);
  assert.match(b, /^factory\/j-1\/code-[0-9a-f]{12}$/);
  assert.equal(jobBranch(patch(), digest), b);
  assert.notEqual(jobBranch(patch({ files: [{ path: "src/main.ts", content: "other" }] }), digest), b);
  assert.notEqual(jobBranch(patch({ baseSha: "b".repeat(40) }), digest), b);
  assert.match(jobBranch(patch({ stage: "tests", files: [{ path: "tests/J-1/a.test.ts", content: "" }] }), digest), /^factory\/j-1\/tests-[0-9a-f]{12}$/);
});

test("the patch crosses between jobs intact, and anything else is refused", () => {
  const p = patch();
  assert.deepEqual(decodeJobPatch(encodeJobPatch(p)), p);
  const enc = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64");
  for (const bad of [
    "not base64!", Buffer.from("{").toString("base64"),
    enc({ ...p, extra: 1 }), enc({ ...p, stage: "deploy" }), enc({ ...p, files: [] }), enc({ ...p, files: [{ path: "a" }] }),
    enc({ ...p, files: [{ path: "a", content: "x", mode: "120000" }] }), enc({ ...p, repository: "" }), enc({ ...p, baseSha: 5 }),
  ]) assert.throws(() => decodeJobPatch(bad), Error, bad);
});
