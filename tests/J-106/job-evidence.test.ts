// J-106: the gate records proof evidence for a product job whose implementation it merged, so the proof query
// (J-201) says the job is proven and the frontier moves on (PRD-002 J-202; ADR-0004, ADR-0005, ADR-0022).
//   - It is given only the product, the pull request's number and the job, and verifies everything again from GitHub:
//     the job is in graph.md; the pull request was opened by the gate app, targeted main, came from that job's code
//     branch in the product repository, was merged by the gate app, and its merge commit is on main; it only added or
//     changed files (possibly none) the job's code may change (under its anchors; never tests/); the job's tests are at its head
//     commit; on that head every check completed, none failed, and one named `test` succeeded; and every job it
//     requires is already proven.
//   - It records what the proof query reads: each of the job's test files as a test node proving the job, and for each
//     a passing "integration" run (the product's `test` check) with the head commit, the check run's link and time.
//   - Recording the same check run again writes nothing. A refusal writes nothing. It never reads a pull request's
//     title or body, and writes only to the records branch, with a token limited to the product repository.
//   - This is also the backfill: J-1, already merged as tictactoe#6 (fbd96713…, head 189befdd…), is recorded without
//     building it again, and then the frontier offers J-2, and the gate refuses to build J-1 again.
// No network calls: GitHub is faked (tests/J-106/records-fake.ts). Locked once merged (ADR-0005).
//
// The implementation exports:
//   src/gate/job-evidence.ts
//     jobEvidence(gateAppOptions) -> { record({ repository, pr, job }) }
//       -> { ok: true, job, recorded: Evidence[], commit?, head, mergeCommit } | { ok: false, reason, detail }
//     EVIDENCE_REFUSALS
import { test } from "node:test";
import assert from "node:assert/strict";
import { EVIDENCE_REFUSALS, jobEvidence } from "../../src/gate/job-evidence.ts";
import { RECORDS_REFUSALS } from "../../src/gate/product-records.ts";
import { jobWriter, JOB_WRITER_REFUSALS } from "../../src/gate/job-writer.ts";
import { nextProductJob, parseProductJobs, PRODUCT_CHECKS, productStore } from "../../src/build-job/product-jobs.ts";
import { provenJobIds } from "../../src/proof/proven.ts";
import {
  appOptions, BASE, BRANCH, COMPLETED, FACTORY, github, GRAPH, HEAD, J1_PULL, MERGE, PRD, PRD_PATH, PRODUCT, reader, RUN_LINK, T0, TEST_CHECK, TYPECHECK_LINK, writes, type Pull,
} from "./records-fake.ts";

const JOBS = parseProductJobs(GRAPH, (p) => (p === PRD_PATH ? PRD : undefined));
const J1 = { repository: PRODUCT, pr: "6", job: "J-1" };
const record = (g: ReturnType<typeof github>, req = J1, factory = FACTORY) => jobEvidence(appOptions(g, factory)).record(req);
const storeOf = (g: ReturnType<typeof github>) => productStore(JOBS, reader(g.recordsFiles()));
const pull = (change: (p: Pull) => void): Record<string, Pull> => { const p = J1_PULL(); change(p); return { "6": p }; };

test("J-1's merged implementation is recorded as evidence the proof query accepts, and the frontier moves to J-2", async () => {
  const g = github();
  const r = await record(g);
  assert.ok(r.ok, JSON.stringify(r));
  assert.equal(r.job, "J-1");
  assert.equal(r.head, HEAD);
  assert.equal(r.mergeCommit, MERGE);
  assert.equal(r.commit, g.world.refs[BRANCH]);
  // The product's `test` check as integration, and its `typecheck` check as type_check (ADR-0027, J-108).
  assert.deepEqual(r.recorded.map((e) => ({ ...e, summary: undefined })), [{
    testNode: "tests/J-1/scaffold.test.ts", checkType: "integration", passed: true, runAt: new Date(COMPLETED), commit: HEAD, runLink: RUN_LINK, summary: undefined,
  }, {
    testNode: "tests/J-1/scaffold.test.ts", checkType: "type_check", passed: true, runAt: new Date(COMPLETED), commit: HEAD, runLink: TYPECHECK_LINK, summary: undefined,
  }]);

  const store = await storeOf(g);
  assert.deepEqual(await provenJobIds(store, PRODUCT_CHECKS, T0), ["J-1"]);
  assert.deepEqual(await store.listEdges({ kind: "proves", dst: "J-1" }), [{ src: "tests/J-1/scaffold.test.ts", dst: "J-1", kind: "proves" }]);
  assert.equal((await store.getNode("tests/J-1/scaffold.test.ts"))?.kind, "test");
  assert.equal((await nextProductJob(JOBS, T0, reader(g.recordsFiles())))?.job.id, "J-2");

  // Only the records branch and its git objects were written.
  for (const w of writes(g)) assert.ok(["/git/trees", "/git/commits", "/git/refs"].some((p) => w.path.endsWith(p)), `${w.method} ${w.path}`);
  assert.equal(g.world.refs["main"], BASE);
});

test("every one of the job's test files at the head commit proves it, unit and browser tests alike", async () => {
  const g = github();
  g.world.headFiles = { ...g.world.headFiles, "tests/J-1/page.spec.ts": "// browser\n", "tests/J-1/helper.ts": "// not a test\n", "tests/J-2/x.test.ts": "// another job's\n" };
  const r = await record(g);
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepEqual(r.recorded.filter((e) => e.checkType === "integration").map((e) => e.testNode).sort(), ["tests/J-1/page.spec.ts", "tests/J-1/scaffold.test.ts"]);
});

test("the gate's own code pull request that changes no file still proves the job, when its tests pass at its head", async () => {
  // The job's tests already passed on the code main had (tictactoe#17: J-2's code already did J-3's). Every other check
  // still applies: the gate's own pull request from the job's code branch, merged by the gate, tests at its head, `test` passed.
  const g = github({ pulls: pull((p) => { p.files = []; }) });
  const r = await record(g);
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepEqual(r.recorded.filter((e) => e.checkType === "integration").map((e) => e.testNode), ["tests/J-1/scaffold.test.ts"]);
  assert.deepEqual(await provenJobIds(await storeOf(g), PRODUCT_CHECKS, T0), ["J-1"]);
  for (const [name, world, reason] of [
    ["from a branch not the gate's", { pulls: pull((p) => { p.files = []; p.head.ref = "my-fix"; }) }, EVIDENCE_REFUSALS.notTheGatePr],
    ["no test file at its head", { pulls: pull((p) => { p.files = []; }), headFiles: { "graph.md": GRAPH } }, EVIDENCE_REFUSALS.noTests],
    ["test failed", { pulls: pull((p) => { p.files = []; }), checks: { [HEAD]: [TEST_CHECK({ conclusion: "failure" })] } }, EVIDENCE_REFUSALS.checkFailed],
  ] as const) {
    const h = github(world as any);
    const s = await record(h);
    assert.equal(!s.ok && s.reason, reason, name);
    assert.deepEqual(writes(h), [], name);
  }
});

test("recording the same check run again writes nothing", async () => {
  const g = github();
  assert.ok((await record(g)).ok);
  const head = g.world.refs[BRANCH];
  const before = writes(g).length;
  const again = await record(g);
  assert.ok(again.ok);
  assert.deepEqual(again.recorded, []);
  assert.equal(again.commit, undefined);
  assert.equal(g.world.refs[BRANCH], head);
  assert.equal(writes(g).length, before);
});

test("a later failing run recorded after the passing one makes the job unproven again: the latest run decides", async () => {
  const g = github();
  assert.ok((await record(g)).ok);
  const store = await storeOf(g);
  await store.recordEvidence({ testNode: "tests/J-1/scaffold.test.ts", checkType: "integration", runAt: new Date("2026-12-19T17:00:00Z"), passed: false });
  assert.deepEqual(await provenJobIds(store, PRODUCT_CHECKS, T0), []);
});

test("each thing the gate verifies, when wrong, refuses the record and writes nothing", async () => {
  const other = { login: "someone" };
  const cases: [string, Parameters<typeof github>[0], typeof J1, string][] = [
    ["opened by someone else", { pulls: pull((p) => { p.user = other; }) }, J1, EVIDENCE_REFUSALS.notTheGatePr],
    ["merged by someone else", { pulls: pull((p) => { p.merged_by = other; }) }, J1, EVIDENCE_REFUSALS.notTheGatePr],
    ["not merged", { pulls: pull((p) => { p.merged = false; p.merge_commit_sha = null; p.merged_by = null; }) }, J1, EVIDENCE_REFUSALS.notMerged],
    ["still open", { pulls: pull((p) => { p.state = "open"; p.merged = false; }) }, J1, EVIDENCE_REFUSALS.notMerged],
    ["closed without merging, though GitHub still names a merge commit", { pulls: pull((p) => { p.merged = false; p.merged_by = null; }) }, J1, EVIDENCE_REFUSALS.notMerged],
    ["said merged while still open", { pulls: pull((p) => { p.state = "open"; }) }, J1, EVIDENCE_REFUSALS.notMerged],
    ["merged but its merge commit is not on main", { compare: "diverged" }, J1, EVIDENCE_REFUSALS.notMerged],
    ["targeted another branch", { pulls: pull((p) => { p.base = { ref: "factory-state" }; }) }, J1, EVIDENCE_REFUSALS.notTheGatePr],
    ["from a fork", { pulls: pull((p) => { p.head.repo = { full_name: "someone/tictactoe" }; }) }, J1, EVIDENCE_REFUSALS.notTheGatePr],
    ["from a tests branch", { pulls: pull((p) => { p.head.ref = "factory/j-1/tests-a7aa49fc2124"; }) }, J1, EVIDENCE_REFUSALS.notTheGatePr],
    ["from another job's code branch", { pulls: pull((p) => { p.head.ref = "factory/j-11/code-e94e604994e8"; }) }, J1, EVIDENCE_REFUSALS.notTheGatePr],
    ["from a branch not the gate's", { pulls: pull((p) => { p.head.ref = "my-fix"; }) }, J1, EVIDENCE_REFUSALS.notTheGatePr],
    ["a file outside the job's anchors", { pulls: pull((p) => { p.files.push({ filename: "README.md", status: "added" }); }) }, J1, EVIDENCE_REFUSALS.notTheJobsCode],
    ["a test file", { pulls: pull((p) => { p.files.push({ filename: "tests/J-1/scaffold.test.ts", status: "modified" }); }) }, J1, EVIDENCE_REFUSALS.notTheJobsCode],
    ["a workflow", { pulls: pull((p) => { p.files.push({ filename: ".github/workflows/ci.yml", status: "modified" }); }) }, J1, EVIDENCE_REFUSALS.notTheJobsCode],
    ["package.json", { pulls: pull((p) => { p.files.push({ filename: "package.json", status: "modified" }); }) }, J1, EVIDENCE_REFUSALS.notTheJobsCode],
    ["a removed file", { pulls: pull((p) => { p.files[0]!.status = "removed"; }) }, J1, EVIDENCE_REFUSALS.notTheJobsCode],
    ["a renamed file", { pulls: pull((p) => { p.files[0]!.status = "renamed"; }) }, J1, EVIDENCE_REFUSALS.notTheJobsCode],
    ["no test file for the job at its head", { headFiles: { "graph.md": GRAPH, "tests/J-1/notes.md": "x", "tests/J-2/a.test.ts": "x" } }, J1, EVIDENCE_REFUSALS.noTests],
    ["a failed check", { checks: { [HEAD]: [TEST_CHECK(), { name: "lint", status: "completed", conclusion: "failure" }] } }, J1, EVIDENCE_REFUSALS.checkFailed],
    ["test failed", { checks: { [HEAD]: [TEST_CHECK({ conclusion: "failure" })] } }, J1, EVIDENCE_REFUSALS.checkFailed],
    ["test cancelled", { checks: { [HEAD]: [TEST_CHECK({ conclusion: "cancelled" })] } }, J1, EVIDENCE_REFUSALS.checkFailed],
    ["a check still running", { checks: { [HEAD]: [TEST_CHECK(), { name: "lint", status: "in_progress", conclusion: null }] } }, J1, EVIDENCE_REFUSALS.checkMissing],
    ["no checks at all", { checks: {} }, J1, EVIDENCE_REFUSALS.checkMissing],
    ["passing checks, none named test", { checks: { [HEAD]: [TEST_CHECK({ name: "lint" })] } }, J1, EVIDENCE_REFUSALS.checkMissing],
    ["test only skipped", { checks: { [HEAD]: [TEST_CHECK({ conclusion: "skipped" })] } }, J1, EVIDENCE_REFUSALS.checkMissing],
    ["a job the graph does not have", {}, { ...J1, job: "J-9" }, EVIDENCE_REFUSALS.unknownJob],
    ["J-2 before J-1 is proven", { pulls: pull((p) => { p.head.ref = "factory/j-2/code-e94e604994e8"; }), headFiles: { "graph.md": GRAPH, "tests/J-2/a.test.ts": "x" } }, { ...J1, job: "J-2" }, EVIDENCE_REFUSALS.requiresUnproven],
    ["not a job ID", {}, { ...J1, job: "J-1; rm" }, EVIDENCE_REFUSALS.badRequest],
    ["not a pull request number", {}, { ...J1, pr: "6/../7" }, EVIDENCE_REFUSALS.badRequest],
    ["this factory repository", {}, { ...J1, repository: FACTORY }, RECORDS_REFUSALS.factoryRepository],
    ["an app installed on all repositories", { installations: [{ id: 41, selection: "all", repositories: [PRODUCT] }] }, J1, RECORDS_REFUSALS.allRepositories],
    ["an app installed on this factory too", { installations: [{ id: 41, selection: "selected", repositories: [PRODUCT, FACTORY] }] }, J1, RECORDS_REFUSALS.installedOnFactory],
  ];
  for (const [name, world, req, reason] of cases) {
    const g = github(world);
    const r = await record(g, req);
    assert.equal(r.ok, false, name);
    assert.equal(!r.ok && r.reason, reason, `${name}: ${JSON.stringify(r)}`);
    assert.deepEqual(writes(g), [], name);
    assert.equal(g.world.refs[BRANCH], undefined, name);
  }
});

test("a check run with no link or no completion time is not evidence", async () => {
  for (const bad of [TEST_CHECK({ html_url: undefined }), TEST_CHECK({ completed_at: null })]) {
    const g = github({ checks: { [HEAD]: [bad] } });
    const r = await record(g);
    assert.equal(!r.ok && r.reason, EVIDENCE_REFUSALS.checkMissing);
    assert.deepEqual(writes(g), []);
  }
});

test("with J-1 recorded, the next job is recorded too once its own pull request is merged", async () => {
  const g = github();
  assert.ok((await record(g)).ok);
  const j2 = J1_PULL();
  j2.number = 12;
  j2.head.ref = "factory/j-2/code-0123456789ab";
  g.world.pulls["12"] = j2;
  g.world.headFiles = { ...g.world.headFiles, "tests/J-2/board.spec.ts": "// board\n" };
  const r = await record(g, { repository: PRODUCT, pr: "12", job: "J-2" });
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepEqual(r.recorded.filter((e) => e.checkType === "integration").map((e) => e.testNode), ["tests/J-2/board.spec.ts"]);
  assert.deepEqual((await provenJobIds(await storeOf(g), PRODUCT_CHECKS, T0)).sort(), ["J-1", "J-2"]);
  assert.equal((await nextProductJob(JOBS, T0, reader(g.recordsFiles())))?.job.id, "J-3");
});

test("the gate never reads the pull request's title or body (the fake throws if it does)", async () => {
  const g = github();
  assert.ok((await record(g)).ok);
  assert.ok(g.calls.some((c) => c.path.endsWith("/pulls/6")));
});

test("once J-1 is recorded, the gate refuses to build J-1 again and builds J-2", async () => {
  const g = github();
  assert.ok((await record(g)).ok);
  const writer = jobWriter(appOptions(g));
  const tests = (job: string) => ({ repository: PRODUCT, job, stage: "tests" as const, baseSha: BASE, title: `${job}: tests`, files: [{ path: `tests/${job}/a.test.ts`, content: "// t\n" }] });
  await assert.rejects(writer.apply(tests("J-1")), (e: any) => e.reason === JOB_WRITER_REFUSALS.notOnFrontier && /J-2 is/.test(e.message));
  assert.equal(await writer.apply(tests("J-2")), `https://github.com/${PRODUCT}/pull/9`);
});
