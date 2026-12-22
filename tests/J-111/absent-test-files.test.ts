// J-111 with J-201 (ADR-0032): a test file that is no longer on a product's main no longer proves its job.
// Why: tictactoe's J-27 stayed proven while its only test file was removed from main (tictactoe #121), because the
// proof query still counted the file's earlier passing evidence. The kit's proof query counts what proves a job; the
// kit leaves superseded items out (SPEC section 5, and schema.sql's proven_job_ids for requirements), so a test
// file gone from main is superseded, and comes back (open) when the file does.
//   src/gate/job-evidence.ts  recordMain: a test node of a known job whose file is not on main's head is set to
//     "superseded"; a superseded one whose file is on main again is set back to "open". A job proven before and not
//     after gets a regression finding, as for failing evidence.
//   src/proof/proven.ts  provenJobIds: a proving test whose node is "superseded" is left out. A job with no other
//     proving test is not proven; a superseded test's failing evidence does not block a job its other tests prove.
// No network calls: GitHub is faked. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { jobEvidence } from "../../src/gate/job-evidence.ts";
import { openRegressions } from "../../src/store/regressions.ts";
import { parseProductJobs, PRODUCT_CHECKS, productStore } from "../../src/build-job/product-jobs.ts";
import { provenJobIds } from "../../src/proof/proven.ts";
import { appOptions, BASE, github, GRAPH, line, PRD, PRD_PATH, PRODUCT, reader, T0, TEST_CHECK, TYPECHECK_CHECK } from "../J-106/records-fake.ts";

const JOBS = parseProductJobs(GRAPH, (p) => (p === PRD_PATH ? PRD : undefined));
const J1 = "tests/J-1/scaffold.test.ts";
const J2 = "tests/J-2/board.spec.ts";
const OLD = "https://github.com/tjgionet/tictactoe/actions/runs/100/job/1000";
const RUN = "https://github.com/tjgionet/tictactoe/actions/runs/200/job/2001";
const TC = "https://github.com/tjgionet/tictactoe/actions/runs/200/job/2002";
const RERUN = "https://github.com/tjgionet/tictactoe/actions/runs/300/job/3001";
const RERUN_TC = "https://github.com/tjgionet/tictactoe/actions/runs/300/job/3002";

function provenBefore(extra: { test: string; job: string; passed: boolean }[] = []) {
  const files: Record<string, string> = { "state/nodes.jsonl": "", "state/edges.jsonl": "", "state/evidence.jsonl": "" };
  for (const { test: t, job, passed } of [{ test: J1, job: "J-1", passed: true }, { test: J2, job: "J-2", passed: true }, ...extra]) {
    files["state/nodes.jsonl"] += line({ op: "node", node: { id: t, graph: "exploration", kind: "test", title: t, status: "open", payload: { job } } });
    files["state/edges.jsonl"] += line({ op: "edge", edge: { src: t, dst: job, kind: "proves" } });
    for (const checkType of ["integration", "type_check"]) {
      files["state/evidence.jsonl"] += line({ op: "evidence", evidence: { testNode: t, checkType, runAt: "2026-12-19T16:00:00.000Z", passed, commit: "c".repeat(40), runLink: OLD } });
    }
  }
  return files;
}
const passing = (link = RUN, tc = TC, at = "2026-12-19T17:00:00Z") => [TEST_CHECK({ html_url: link, completed_at: at }), TYPECHECK_CHECK({ html_url: tc, completed_at: at })];
const noReports = async () => ({ ok: false as const, detail: "none" });
const storeOf = (g: ReturnType<typeof github>) => productStore(JOBS, reader(g.recordsFiles()));

test("a test file gone from main is superseded, its job is no longer proven, and a regression finding is opened", async () => {
  const g = github({ main: { "graph.md": GRAPH, [PRD_PATH]: PRD, [J1]: "// J-1\n", "src/main.ts": "export {};\n" }, checks: { [BASE]: passing() } });
  g.commitRecords(provenBefore(), "earlier proofs");
  const r = await jobEvidence(appOptions(g)).recordMain({ repository: PRODUCT, readReports: noReports });
  assert.ok(r.ok, JSON.stringify(r));
  const store = await storeOf(g);
  assert.equal((await store.getNode(J2))?.status, "superseded");
  assert.equal((await store.getNode(J1))?.status, "open");
  assert.deepEqual(await provenJobIds(store, PRODUCT_CHECKS, T0), ["J-1"]);
  assert.deepEqual(r.regressions, ["J-2"]);
  assert.deepEqual((await openRegressions(store)).map((f) => (f.payload as { job: string }).job), ["J-2"]);
});

test("when the file is back on main its test is open again, and a passing run proves the job again", async () => {
  const g = github({ main: { "graph.md": GRAPH, [PRD_PATH]: PRD, [J1]: "// J-1\n", "src/main.ts": "export {};\n" }, checks: { [BASE]: passing() } });
  g.commitRecords(provenBefore(), "earlier proofs");
  assert.ok((await jobEvidence(appOptions(g)).recordMain({ repository: PRODUCT, readReports: noReports })).ok);

  const back = github({ main: { "graph.md": GRAPH, [PRD_PATH]: PRD, [J1]: "// J-1\n", [J2]: "// J-2\n", "src/main.ts": "export {};\n" }, checks: { [BASE]: passing(RERUN, RERUN_TC, "2026-12-19T17:30:00Z") } });
  back.commitRecords(g.recordsFiles()!, "records so far");
  const r = await jobEvidence(appOptions(back)).recordMain({ repository: PRODUCT, readReports: noReports });
  assert.ok(r.ok, JSON.stringify(r));
  const store = await storeOf(back);
  assert.equal((await store.getNode(J2))?.status, "open");
  assert.deepEqual(await provenJobIds(store, PRODUCT_CHECKS, T0), ["J-1", "J-2"]);
  assert.deepEqual(r.resolved, ["J-2"]);
});

test("a superseded test's failing evidence does not block a job that its other test proves", async () => {
  const OLD_J2 = "tests/J-2/old-name.spec.ts";
  const files = provenBefore([{ test: OLD_J2, job: "J-2", passed: false }]);
  files["state/nodes.jsonl"] += line({ op: "status", id: OLD_J2, status: "superseded" });
  const store = await productStore(JOBS, reader(files));
  assert.equal((await store.getNode(OLD_J2))?.status, "superseded", "the fixture's status line is read");
  assert.deepEqual(await provenJobIds(store, PRODUCT_CHECKS, T0), ["J-1", "J-2"]);
});
