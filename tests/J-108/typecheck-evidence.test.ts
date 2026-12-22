// J-108 (ADR-0027): a product job is proven by its tests and its type check. The gate records the product's `test`
// check as `integration` and its `typecheck` check as `type_check`, and the proof query requires both. A job proven
// before its product had a type check is proven again once main's passing `typecheck` is recorded for it (backfill).
//   - When it records a merged job's evidence (src/gate/job-evidence.ts record), a successful `typecheck` check on the
//     head commit is required, as `test` is: without one the record is refused (check_missing) and nothing is written;
//     a failed one refuses too (check_failed).
//   - recordMainTypecheck({ repository, job }) backfills: for a job the gate already recorded `integration` evidence
//     for, it reads main's head commit; if every check there finished and none failed, and `typecheck` succeeded, it
//     records `type_check` evidence for each of the job's test files there. Recording the same run again writes
//     nothing. It refuses a job with no evidence yet (no_evidence), a missing or unfinished typecheck
//     (check_missing), a failed check (check_failed), and a job with no test file on main (no_tests).
// No network calls: GitHub is faked (tests/J-106/records-fake.ts). Locked once merged (ADR-0005); this version
// replaces the first step's, with the owner's approval (ADR-0028).
import { test } from "node:test";
import assert from "node:assert/strict";
import { EVIDENCE_REFUSALS, jobEvidence } from "../../src/gate/job-evidence.ts";
import { PRODUCT_CHECKS, PRODUCT_CHECK_TYPES, parseProductJobs, productStore } from "../../src/build-job/product-jobs.ts";
import { provenJobIds } from "../../src/proof/proven.ts";
import { appOptions, BASE, github, GRAPH, HEAD, line, PRD, PRD_PATH, PRODUCT, reader, T0, TEST_CHECK, TYPECHECK_CHECK, TYPECHECK_LINK, writes } from "../J-106/records-fake.ts";

const JOBS = parseProductJobs(GRAPH, (p) => (p === PRD_PATH ? PRD : undefined));
const J1 = { repository: PRODUCT, pr: "6", job: "J-1" };
const storeOf = async (g: ReturnType<typeof github>) => productStore(JOBS, reader(g.recordsFiles()));
/** J-1's records as the gate wrote them before its product had a type check: integration evidence only. */
const BEFORE_TYPECHECK = {
  "state/nodes.jsonl": line({ op: "node", node: { id: "tests/J-1/scaffold.test.ts", graph: "exploration", kind: "test", title: "tests/J-1/scaffold.test.ts", status: "open" } }),
  "state/edges.jsonl": line({ op: "edge", edge: { src: "tests/J-1/scaffold.test.ts", dst: "J-1", kind: "proves" } }),
  "state/evidence.jsonl": line({ op: "evidence", evidence: { testNode: "tests/J-1/scaffold.test.ts", checkType: "integration", runAt: "2026-12-19T16:07:32.000Z", passed: true, commit: HEAD, runLink: "https://example.invalid/test" } }),
};

test("the typecheck check is required beside test: integration and type_check", () => {
  assert.deepEqual(PRODUCT_CHECK_TYPES, { test: "integration", typecheck: "type_check" });
  assert.deepEqual(PRODUCT_CHECKS, ["integration", "type_check"]);
});

test("a merged job's typecheck is recorded as type_check evidence, and the job is proven only with both", async () => {
  const g = github({ checks: { [HEAD]: [TEST_CHECK(), TYPECHECK_CHECK()] } });
  const r = await jobEvidence(appOptions(g)).record(J1);
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepEqual(r.recorded.map((e) => e.checkType), ["integration", "type_check"]);
  const tc = r.recorded.find((e) => e.checkType === "type_check")!;
  assert.deepEqual([tc.runLink, tc.commit, tc.passed], [TYPECHECK_LINK, HEAD, true]);
  assert.deepEqual(await provenJobIds(await storeOf(g), PRODUCT_CHECKS, T0), ["J-1"]);
});

test("without a successful typecheck, a merged job is not recorded, and nothing is written", async () => {
  for (const [name, checks, reason] of [
    ["no typecheck", [TEST_CHECK()], EVIDENCE_REFUSALS.checkMissing],
    ["typecheck failed", [TEST_CHECK(), TYPECHECK_CHECK({ conclusion: "failure" })], EVIDENCE_REFUSALS.checkFailed],
    ["typecheck still running", [TEST_CHECK(), TYPECHECK_CHECK({ status: "in_progress", conclusion: null })], EVIDENCE_REFUSALS.checkMissing],
    ["typecheck only skipped", [TEST_CHECK(), TYPECHECK_CHECK({ conclusion: "skipped" })], EVIDENCE_REFUSALS.checkMissing],
  ] as const) {
    const g = github({ checks: { [HEAD]: [...checks] } });
    const r = await jobEvidence(appOptions(g)).record(J1);
    assert.equal(!r.ok && r.reason, reason, `${name}: ${JSON.stringify(r)}`);
    assert.deepEqual(writes(g), [], name);
  }
});

test("backfill: a job proven before its product had a type check is proven again once main's typecheck is recorded", async () => {
  const g = github({ checks: { [BASE]: [TEST_CHECK(), TYPECHECK_CHECK()] } });
  g.commitRecords(BEFORE_TYPECHECK);
  assert.deepEqual(await provenJobIds(await storeOf(g), PRODUCT_CHECKS, T0), [], "integration alone no longer proves it");
  const r = await jobEvidence(appOptions(g)).recordMainTypecheck({ repository: PRODUCT, job: "J-1" });
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepEqual(r.recorded.map((e) => [e.testNode, e.checkType, e.commit, e.runLink]), [["tests/J-1/scaffold.test.ts", "type_check", BASE, TYPECHECK_LINK]]);
  assert.deepEqual(await provenJobIds(await storeOf(g), PRODUCT_CHECKS, T0), ["J-1"]);
  const before = writes(g).length;
  const again = await jobEvidence(appOptions(g)).recordMainTypecheck({ repository: PRODUCT, job: "J-1" });
  assert.ok(again.ok);
  assert.deepEqual(again.recorded, []);
  assert.equal(writes(g).length, before, "the same run again writes nothing");
});

test("backfill refuses what it cannot verify, and writes nothing", async () => {
  for (const [name, mainChecks, seed, job, reason] of [
    ["no evidence yet", [TEST_CHECK(), TYPECHECK_CHECK()], false, "J-1", EVIDENCE_REFUSALS.noEvidence],
    ["no typecheck on main", [TEST_CHECK()], true, "J-1", EVIDENCE_REFUSALS.checkMissing],
    ["typecheck still running", [TEST_CHECK(), TYPECHECK_CHECK({ status: "in_progress", conclusion: null })], true, "J-1", EVIDENCE_REFUSALS.checkMissing],
    ["typecheck failed", [TEST_CHECK(), TYPECHECK_CHECK({ conclusion: "failure" })], true, "J-1", EVIDENCE_REFUSALS.checkFailed],
    ["another check failed", [TEST_CHECK({ conclusion: "failure" }), TYPECHECK_CHECK()], true, "J-1", EVIDENCE_REFUSALS.checkFailed],
    ["a job the graph does not have", [TYPECHECK_CHECK()], true, "J-9", EVIDENCE_REFUSALS.unknownJob],
    ["not a job ID", [TYPECHECK_CHECK()], true, "J-1; rm", EVIDENCE_REFUSALS.badRequest],
  ] as const) {
    const g = github({ checks: { [BASE]: [...mainChecks] } });
    if (seed) g.commitRecords(BEFORE_TYPECHECK);
    const before = writes(g).length;
    const r = await jobEvidence(appOptions(g)).recordMainTypecheck({ repository: PRODUCT, job });
    assert.equal(!r.ok && r.reason, reason, `${name}: ${JSON.stringify(r)}`);
    assert.equal(writes(g).length, before, name);
  }
  assert.equal(EVIDENCE_REFUSALS.noEvidence, "no_evidence");
});

test("backfill refuses a job with no test file on main", async () => {
  const g = github({ checks: { [BASE]: [TEST_CHECK(), TYPECHECK_CHECK()] }, main: { "graph.md": GRAPH, [PRD_PATH]: PRD } });
  g.commitRecords(BEFORE_TYPECHECK);
  const before = writes(g).length;
  const r = await jobEvidence(appOptions(g)).recordMainTypecheck({ repository: PRODUCT, job: "J-1" });
  assert.equal(!r.ok && r.reason, EVIDENCE_REFUSALS.noTests);
  assert.equal(writes(g).length, before);
});
