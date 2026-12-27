// J-111 (ADR-0032): the gate records one CI run on a product's main as evidence for every job's test files, and a
// job that was proven and no longer is gets a regression finding (kit E10, an escaped defect), which the gate closes
// when the job is proven again. The run's per-file reports are read through readReports, which the workflow gives the
// factory's own token for (the gate app has no actions permission). A report never turns a failed check into a pass:
// when a check failed and its reports name no failing file, every file fails.
//   src/gate/job-evidence.ts  jobEvidence(o).recordMain({ repository, readReports })
//     readReports(runLink, artifact: "test-report" | "typecheck-report")
//       -> { ok: true, files: { "unit.txt"?, "playwright.json"?, "typecheck.txt"? } } | { ok: false, detail }
//     -> { ok: true, head, recorded: Evidence[], regressions: string[], resolved: string[], commit? } | { ok: false, reason, detail }
//     Reads main's head, its test files, and its latest `test` and `typecheck` check runs; refuses check_missing
//     (writing nothing) while either is missing or unfinished. Reports are read for a check that failed, and the test
//     report always: a skipped test is not a pass (J-188).
//     Recording the same run again writes nothing.
//   src/store/regressions.ts  REGRESSION_FINDING = "regression-finding"; openRegressions(store) -> open finding nodes
//     A regression finding: an exploration node of that kind, open, payload { job, commit, runLink, failing: paths },
//     with no "challenges" edge (its failing evidence already unproves the job). Resolved: status "superseded".
// No network calls: GitHub is faked. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { EVIDENCE_REFUSALS, jobEvidence } from "../../src/gate/job-evidence.ts";
import { openRegressions, REGRESSION_FINDING } from "../../src/store/regressions.ts";
import { parseProductJobs, PRODUCT_CHECKS, productStore } from "../../src/build-job/product-jobs.ts";
import { provenJobIds } from "../../src/proof/proven.ts";
import { appOptions, BASE, github, GRAPH, line, PRD, PRD_PATH, PRODUCT, reader, T0, TEST_CHECK, TYPECHECK_CHECK, writes } from "../J-106/records-fake.ts";

const JOBS = parseProductJobs(GRAPH, (p) => (p === PRD_PATH ? PRD : undefined));
const J1 = "tests/J-1/scaffold.test.ts";
const J2 = "tests/J-2/board.spec.ts";
const OLD = "https://github.com/tjgionet/tictactoe/actions/runs/100/job/1000";
const RUN = "https://github.com/tjgionet/tictactoe/actions/runs/200/job/2001";
const TC = "https://github.com/tjgionet/tictactoe/actions/runs/200/job/2002";
const RERUN = "https://github.com/tjgionet/tictactoe/actions/runs/300/job/3001";
const RERUN_TC = "https://github.com/tjgionet/tictactoe/actions/runs/300/job/3002";
const AT = "2026-12-19T17:00:00Z";
const LATER = "2026-12-19T17:30:00Z";

/** Records where J-1 and J-2 were proven by an older run. */
function provenBefore() {
  const files: Record<string, string> = { "state/nodes.jsonl": "", "state/edges.jsonl": "", "state/evidence.jsonl": "" };
  for (const [job, t] of [["J-1", J1], ["J-2", J2]] as const) {
    files["state/nodes.jsonl"] += line({ op: "node", node: { id: t, graph: "exploration", kind: "test", title: t, status: "open", payload: { job } } });
    files["state/edges.jsonl"] += line({ op: "edge", edge: { src: t, dst: job, kind: "proves" } });
    for (const checkType of ["integration", "type_check"]) {
      files["state/evidence.jsonl"] += line({ op: "evidence", evidence: { testNode: t, checkType, runAt: "2026-12-19T16:00:00.000Z", passed: true, commit: "c".repeat(40), runLink: OLD } });
    }
  }
  return files;
}

function world(checks: ReturnType<typeof TEST_CHECK>[]) {
  const g = github({
    main: { "graph.md": GRAPH, [PRD_PATH]: PRD, [J1]: "// J-1\n", [J2]: "// J-2\n", "src/main.ts": "export {};\n" },
    checks: { [BASE]: checks },
  });
  g.commitRecords(provenBefore(), "earlier proofs");
  return g;
}
const passing = (link = RUN, tc = TC, at = AT) => [TEST_CHECK({ html_url: link, completed_at: at }), TYPECHECK_CHECK({ html_url: tc, completed_at: at })];
const storeOf = (g: ReturnType<typeof github>) => productStore(JOBS, reader(g.recordsFiles()));
const proven = async (g: ReturnType<typeof github>) => provenJobIds(await storeOf(g), PRODUCT_CHECKS, T0);

function reports(files: Record<string, Record<string, string>>) {
  const reads: [string, string][] = [];
  const readReports = async (runLink: string, artifact: "test-report" | "typecheck-report") => {
    reads.push([runLink, artifact]);
    const f = files[artifact];
    return f ? { ok: true as const, files: f } : { ok: false as const, detail: `no ${artifact}` };
  };
  return { reads, readReports };
}
const pw = (file: string, status: string) => JSON.stringify({ config: { rootDir: "/w/tests" }, suites: [{ title: file, file, specs: [{ title: "t", file, tests: [{ projectName: "phone", status }] }], suites: [] }] });

test("a passing run on main re-proves every job's test files, and recording it again writes nothing", async () => {
  const g = world(passing());
  const r0 = reports({});
  const r = await jobEvidence(appOptions(g)).recordMain({ repository: PRODUCT, readReports: r0.readReports });
  assert.ok(r.ok, JSON.stringify(r));
  assert.equal(r.head, BASE);
  assert.deepEqual(r.recorded.map((e) => [e.testNode, e.checkType, e.passed, e.commit, e.runLink]).sort(), [
    [J1, "integration", true, BASE, RUN], [J1, "type_check", true, BASE, TC], [J2, "integration", true, BASE, RUN], [J2, "type_check", true, BASE, TC],
  ].sort());
  assert.deepEqual(r.regressions, []);
  assert.deepEqual(r0.reads, [[RUN, "test-report"]], "a passing run's report is read for skipped tests (J-188)");
  assert.deepEqual(await proven(g), ["J-1", "J-2"]);
  const before = writes(g).length;
  const again = await jobEvidence(appOptions(g)).recordMain({ repository: PRODUCT, readReports: r0.readReports });
  assert.ok(again.ok);
  assert.deepEqual(again.recorded, []);
  assert.equal(writes(g).length, before, "the same run is never recorded twice");
});

test("a failing spec unproves only its job, records a regression finding, and a later passing run resolves it", async () => {
  const g = world([TEST_CHECK({ html_url: RUN, completed_at: AT, conclusion: "failure" }), TYPECHECK_CHECK({ html_url: TC, completed_at: AT })]);
  const r1 = reports({ "test-report": { "unit.txt": `pass ${J1}\n`, "playwright.json": pw("J-2/board.spec.ts", "unexpected") } });
  const r = await jobEvidence(appOptions(g)).recordMain({ repository: PRODUCT, readReports: r1.readReports });
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepEqual(r1.reads, [[RUN, "test-report"]]);
  assert.deepEqual(r.regressions, ["J-2"]);
  assert.deepEqual(await proven(g), ["J-1"]);
  const store = await storeOf(g);
  const open = await openRegressions(store);
  assert.equal(open.length, 1);
  assert.equal(open[0]!.kind, REGRESSION_FINDING);
  assert.equal(open[0]!.status, "open");
  assert.deepEqual(open[0]!.payload, { job: "J-2", commit: BASE, runLink: RUN, failing: [J2] });
  assert.deepEqual(await store.listEdges({ kind: "challenges", src: open[0]!.id }), [], "no challenge: the failing evidence already unproves it");

  g.world.checks[BASE] = passing(RERUN, RERUN_TC, LATER);
  const fixed = await jobEvidence(appOptions(g)).recordMain({ repository: PRODUCT, readReports: reports({}).readReports });
  assert.ok(fixed.ok, JSON.stringify(fixed));
  assert.deepEqual(fixed.resolved, ["J-2"]);
  assert.deepEqual(fixed.regressions, []);
  assert.deepEqual(await proven(g), ["J-1", "J-2"]);
  const after = await storeOf(g);
  assert.deepEqual(await openRegressions(after), []);
  assert.equal((await after.getNode(open[0]!.id))?.status, "superseded");
});

test("a report never turns a failed check into a pass", async () => {
  // test failed, but its report says every file passed: the report is not believed.
  let g = world([TEST_CHECK({ html_url: RUN, completed_at: AT, conclusion: "failure" }), TYPECHECK_CHECK({ html_url: TC, completed_at: AT })]);
  let r = await jobEvidence(appOptions(g)).recordMain({ repository: PRODUCT, readReports: reports({ "test-report": { "unit.txt": `pass ${J1}\n`, "playwright.json": pw("J-2/board.spec.ts", "expected") } }).readReports });
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepEqual(r.regressions.sort(), ["J-1", "J-2"]);
  assert.deepEqual(await proven(g), []);
  const found = await openRegressions(await storeOf(g));
  assert.deepEqual(found.map((f) => (f.payload as { job: string; failing: string[] })).map((p) => [p.job, p.failing]).sort(),
    [["J-1", [J1]], ["J-2", [J2]]], "each finding names only its own job's failing files");
  // typecheck failed and its report has no error lines: every file's type_check fails.
  g = world([TEST_CHECK({ html_url: RUN, completed_at: AT }), TYPECHECK_CHECK({ html_url: TC, completed_at: AT, conclusion: "failure" })]);
  r = await jobEvidence(appOptions(g)).recordMain({ repository: PRODUCT, readReports: reports({ "typecheck-report": { "typecheck.txt": "npm error\n" } }).readReports });
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepEqual(r.regressions.sort(), ["J-1", "J-2"]);
  // typecheck failed and its report cannot be read: every file's type_check fails.
  g = world([TEST_CHECK({ html_url: RUN, completed_at: AT }), TYPECHECK_CHECK({ html_url: TC, completed_at: AT, conclusion: "failure" })]);
  r = await jobEvidence(appOptions(g)).recordMain({ repository: PRODUCT, readReports: reports({}).readReports });
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepEqual(r.regressions.sort(), ["J-1", "J-2"]);
  // typecheck failed with an error in a test file only: that job alone.
  g = world([TEST_CHECK({ html_url: RUN, completed_at: AT }), TYPECHECK_CHECK({ html_url: TC, completed_at: AT, conclusion: "failure" })]);
  r = await jobEvidence(appOptions(g)).recordMain({ repository: PRODUCT, readReports: reports({ "typecheck-report": { "typecheck.txt": `${J2}(3,1): error TS2322: no\n` } }).readReports });
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepEqual(r.regressions, ["J-2"]);
  assert.deepEqual(await proven(g), ["J-1"]);
});

test("the latest finished run of each check is the one recorded", async () => {
  const g = world([
    TEST_CHECK({ html_url: RUN, completed_at: AT, conclusion: "failure" }), TEST_CHECK({ html_url: RERUN, completed_at: LATER }),
    TYPECHECK_CHECK({ html_url: TC, completed_at: AT }),
  ]);
  const r = await jobEvidence(appOptions(g)).recordMain({ repository: PRODUCT, readReports: reports({}).readReports });
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepEqual(r.regressions, []);
  assert.ok(r.recorded.filter((e) => e.checkType === "integration").every((e) => e.runLink === RERUN && e.passed));
});

test("while main's checks are missing or unfinished, nothing is recorded", async () => {
  for (const checks of [[TEST_CHECK({ html_url: RUN, completed_at: AT })], [TEST_CHECK({ html_url: RUN, status: "in_progress", conclusion: null }), TYPECHECK_CHECK({ html_url: TC, completed_at: AT })]]) {
    const g = world(checks);
    const before = writes(g).length;
    const r = await jobEvidence(appOptions(g)).recordMain({ repository: PRODUCT, readReports: reports({}).readReports });
    assert.equal(!r.ok && r.reason, EVIDENCE_REFUSALS.checkMissing, JSON.stringify(r));
    assert.equal(writes(g).length, before);
  }
});
