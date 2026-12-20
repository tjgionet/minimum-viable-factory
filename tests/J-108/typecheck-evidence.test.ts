// J-108 (ADR-0027), first step: the gate records a product's `typecheck` check as `type_check` evidence, beside its
// `test` check as `integration`, and can backfill it for a job already proven. Requiring it for proof comes later,
// once the product has the check and its jobs are backfilled, so no proven job becomes unproven in between.
//   - When it records a merged job's evidence (src/gate/job-evidence.ts record), a successful `typecheck` check on the
//     head commit is recorded as `type_check` evidence for each of the job's test files. A product with no
//     `typecheck` check yet is still recorded, with `integration` evidence only; a failing one refuses, as any failed
//     check does.
//   - recordMainTypecheck({ repository, job }) backfills: for a job the gate already recorded `integration` evidence
//     for, it reads main's head commit; if every check there finished and none failed, and `typecheck` succeeded, it
//     records `type_check` evidence for each of the job's test files there. Recording the same run again writes
//     nothing. It refuses a job with no evidence yet (no_evidence), a missing or unfinished typecheck
//     (check_missing), a failed check (check_failed), and a job with no test file on main (no_tests).
//   src/build-job/product-jobs.ts PRODUCT_OPTIONAL_CHECK_TYPES = { typecheck: "type_check" }
// No network calls: GitHub is faked (tests/J-106/records-fake.ts). Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { EVIDENCE_REFUSALS, jobEvidence } from "../../src/gate/job-evidence.ts";
import { PRODUCT_OPTIONAL_CHECK_TYPES, parseProductJobs, productStore } from "../../src/build-job/product-jobs.ts";
import { appOptions, BASE, github, GRAPH, HEAD, PRD, PRD_PATH, PRODUCT, reader, TEST_CHECK, writes } from "../J-106/records-fake.ts";

const JOBS = parseProductJobs(GRAPH, (p) => (p === PRD_PATH ? PRD : undefined));
const J1 = { repository: PRODUCT, pr: "6", job: "J-1" };
const TC_LINK = "https://github.com/tjgionet/tictactoe/actions/runs/50508957201/job/155848713999";
const TYPECHECK = (o: Record<string, unknown> = {}) => TEST_CHECK({ name: "typecheck", html_url: TC_LINK, ...o });
const evidenceOf = async (g: ReturnType<typeof github>) => {
  const store = await productStore(JOBS, reader(g.recordsFiles()));
  return store.listEvidence("tests/J-1/scaffold.test.ts");
};

test("the typecheck check is the type_check check type, and is optional for now", () => {
  assert.deepEqual(PRODUCT_OPTIONAL_CHECK_TYPES, { typecheck: "type_check" });
});

test("a merged job's successful typecheck is recorded as type_check evidence beside its tests", async () => {
  const g = github({ checks: { [HEAD]: [TEST_CHECK(), TYPECHECK()] } });
  const r = await jobEvidence(appOptions(g)).record(J1);
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepEqual(r.recorded.map((e) => e.checkType).sort(), ["integration", "type_check"]);
  const tc = r.recorded.find((e) => e.checkType === "type_check")!;
  assert.equal(tc.runLink, TC_LINK);
  assert.equal(tc.commit, HEAD);
  assert.equal(tc.passed, true);
  assert.deepEqual((await evidenceOf(g)).map((e) => e.checkType).sort(), ["integration", "type_check"]);
});

test("without a typecheck check, the job is still recorded with its tests' evidence only", async () => {
  const g = github();
  const r = await jobEvidence(appOptions(g)).record(J1);
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepEqual(r.recorded.map((e) => e.checkType), ["integration"]);
  const failed = github({ checks: { [HEAD]: [TEST_CHECK(), TYPECHECK({ conclusion: "failure" })] } });
  const f = await jobEvidence(appOptions(failed)).record(J1);
  assert.equal(!f.ok && f.reason, EVIDENCE_REFUSALS.checkFailed);
  assert.deepEqual(writes(failed), []);
});

test("backfill: a passing typecheck on main is recorded for a job already proven, once", async () => {
  const g = github({ checks: { [HEAD]: [TEST_CHECK()], [BASE]: [TEST_CHECK(), TYPECHECK()] } });
  assert.ok((await jobEvidence(appOptions(g)).record(J1)).ok);
  const r = await jobEvidence(appOptions(g)).recordMainTypecheck({ repository: PRODUCT, job: "J-1" });
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepEqual(r.recorded.map((e) => [e.testNode, e.checkType, e.commit, e.runLink]), [["tests/J-1/scaffold.test.ts", "type_check", BASE, TC_LINK]]);
  assert.deepEqual((await evidenceOf(g)).map((e) => e.checkType).sort(), ["integration", "type_check"]);
  const before = writes(g).length;
  const again = await jobEvidence(appOptions(g)).recordMainTypecheck({ repository: PRODUCT, job: "J-1" });
  assert.ok(again.ok);
  assert.deepEqual(again.recorded, []);
  assert.equal(writes(g).length, before, "the same run again writes nothing");
});

test("backfill refuses what it cannot verify, and writes nothing", async () => {
  const proven = { [HEAD]: [TEST_CHECK()] };
  for (const [name, world, recordFirst, job, reason] of [
    ["no evidence yet", { checks: { [BASE]: [TEST_CHECK(), TYPECHECK()] } }, false, "J-1", EVIDENCE_REFUSALS.noEvidence],
    ["no typecheck on main", { checks: { ...proven, [BASE]: [TEST_CHECK()] } }, true, "J-1", EVIDENCE_REFUSALS.checkMissing],
    ["typecheck still running", { checks: { ...proven, [BASE]: [TEST_CHECK(), TYPECHECK({ status: "in_progress", conclusion: null })] } }, true, "J-1", EVIDENCE_REFUSALS.checkMissing],
    ["typecheck failed", { checks: { ...proven, [BASE]: [TEST_CHECK(), TYPECHECK({ conclusion: "failure" })] } }, true, "J-1", EVIDENCE_REFUSALS.checkFailed],
    ["another check failed", { checks: { ...proven, [BASE]: [TEST_CHECK({ conclusion: "failure" }), TYPECHECK()] } }, true, "J-1", EVIDENCE_REFUSALS.checkFailed],
    ["a job the graph does not have", { checks: { ...proven, [BASE]: [TYPECHECK()] } }, true, "J-9", EVIDENCE_REFUSALS.unknownJob],
    ["not a job ID", { checks: { ...proven, [BASE]: [TYPECHECK()] } }, true, "J-1; rm", EVIDENCE_REFUSALS.badRequest],
  ] as const) {
    const g = github(world as any);
    if (recordFirst) assert.ok((await jobEvidence(appOptions(g)).record(J1)).ok, name);
    const before = writes(g).length;
    const r = await jobEvidence(appOptions(g)).recordMainTypecheck({ repository: PRODUCT, job });
    assert.equal(!r.ok && r.reason, reason, `${name}: ${JSON.stringify(r)}`);
    assert.equal(writes(g).length, before, name);
  }
  assert.equal(EVIDENCE_REFUSALS.noEvidence, "no_evidence");
});

test("backfill refuses a job with no test file on main", async () => {
  const g = github({ checks: { [HEAD]: [TEST_CHECK()], [BASE]: [TEST_CHECK(), TYPECHECK()] }, main: { "graph.md": GRAPH, [PRD_PATH]: PRD } });
  assert.ok((await jobEvidence(appOptions(g)).record(J1)).ok);
  const before = writes(g).length;
  const r = await jobEvidence(appOptions(g)).recordMainTypecheck({ repository: PRODUCT, job: "J-1" });
  assert.equal(!r.ok && r.reason, EVIDENCE_REFUSALS.noTests);
  assert.equal(writes(g).length, before);
});
