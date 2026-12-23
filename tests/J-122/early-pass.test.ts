// J-122 (ADR-0039, as accepted with option B on 2026-12-22): a job's new tests must fail before its code; if they pass,
// the gate merges no code and the owner decides.
// Why: in tictactoe v4, J-24 and J-27 were proven with their defects on the page: their tests already passed on main
// before any of their code (tictactoe #117, #127), and a test-writer lesson against it did not prevent it.
//   src/gate/early-pass.ts
//     earlyPassCheck({ call, job, readReports }) -> { status: "detected", commit, runLink, files } | "pending" | "clear"
//       commit: the oldest commit on main that touched tests/<job> (the last of GET /commits?path=tests/<job>&sha=main);
//       files: the job's test files at that commit. The `test` check there: missing or running -> pending; success ->
//       detected; failed -> the run's per-file reports decide: any of the job's files not passing -> clear; all passing
//       -> detected; reports unreadable -> clear (never blocks on missing evidence).
//     recordEarlyPass(store, { job, commit, runLink, files, pr?, at }) -> the challenge's ID: an open "finding" whose
//       payload.challenge is EARLY_PASS_CHALLENGE ("tests-pass-before-code"), with a "challenges" edge to the job; one
//       open per job. An open challenge keeps the job unproven and off the frontier; the owner's dismissal (with a
//       reason) accepts that earlier jobs met the criteria.
//   src/gate/job-writer.ts  jobWriter({ ..., earlyPass }) asks earlyPass before it merges an implementation whose
//     checks passed: pending waits; detected refuses with JOB_WRITER_REFUSALS.testsPassBeforeCode.
//   src/gate/job-apply-cli.ts  passes earlyPass (earlyPassCheck), and on that refusal records the challenge and closes
//     the pull request. It is not a counted refusal (the agent's code was not at fault).
// No network calls. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { EARLY_PASS_CHALLENGE, earlyPassCheck, recordEarlyPass } from "../../src/gate/early-pass.ts";
import { JOB_WRITER_REFUSALS } from "../../src/gate/job-writer.ts";
import { COUNTED_REFUSALS } from "../../src/store/attempts.ts";
import { parseProductJobs, PRODUCT_CHECKS, productStore } from "../../src/build-job/product-jobs.ts";
import { provenJobIds } from "../../src/proof/proven.ts";
import { frontierJobs } from "../../src/coordinator/frontier.ts";
import { dismissChallenge } from "../../src/reviewer/challenges.ts";
import { GRAPH, PRD, PRD_PATH } from "../J-103/tictactoe.ts";

const OLD = "a".repeat(40);
const NEW = "b".repeat(40);
const RUN = "https://github.com/tjgionet/tictactoe/actions/runs/1/job/2";
const F1 = "tests/J-5/result.spec.ts";
const F2 = "tests/J-5/logic.test.ts";
const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status });

function github(o: { test?: { status: string; conclusion: string | null } | null; files?: string[] } = {}) {
  const paths: string[] = [];
  const call = async (path: string) => {
    paths.push(path);
    if (path.startsWith("/commits?path=")) return json([{ sha: NEW }, { sha: OLD }]);
    if (path === `/git/trees/${OLD}?recursive=1`) return json({ tree: (o.files ?? [F1, F2]).map((p) => ({ path: p, type: "blob" })).concat([{ path: "tests/J-5", type: "tree" }, { path: "tests/J-50/x.test.ts", type: "blob" }]) });
    if (path === `/commits/${OLD}/check-runs?per_page=100`) {
      const runs = o.test === null ? [] : [{ name: "test", ...(o.test ?? { status: "completed", conclusion: "success" }), html_url: RUN }];
      return json({ total_count: runs.length, check_runs: runs });
    }
    return json({}, 404);
  };
  return { call, paths };
}
const pw = (files: [string, string][]) => JSON.stringify({ config: { rootDir: "/w/tests" }, suites: files.map(([f, status]) => ({ title: f, file: f, specs: [{ title: "t", file: f, tests: [{ projectName: "phone", status }] }], suites: [] })) });
const reports = (files: { "unit.txt"?: string; "playwright.json"?: string } | null) => async () => (files ? { ok: true as const, files } : { ok: false as const, detail: "expired" });

test("tests that passed where they were added are detected, at the oldest commit that added them", async () => {
  const g = github();
  const r = await earlyPassCheck({ call: g.call, job: "J-5", readReports: reports(null) });
  assert.deepEqual(r, { status: "detected", commit: OLD, runLink: RUN, files: [F2, F1].sort() });
  assert.ok(g.paths[0]!.startsWith(`/commits?path=${encodeURIComponent("tests/J-5")}`));
});

test("a failed check is read per file: one of the job's files failing clears it, all passing is detected", async () => {
  const failed = { status: "completed", conclusion: "failure" };
  const some = await earlyPassCheck({ call: github({ test: failed }).call, job: "J-5", readReports: reports({ "unit.txt": `pass ${F2}\n`, "playwright.json": pw([["J-5/result.spec.ts", "unexpected"]]) }) });
  assert.equal(some.status, "clear");
  const none = await earlyPassCheck({ call: github({ test: failed }).call, job: "J-5", readReports: reports({ "unit.txt": `pass ${F2}\n`, "playwright.json": pw([["J-5/result.spec.ts", "expected"], ["J-6/x.spec.ts", "unexpected"]]) }) });
  assert.equal(none.status, "detected", "another job's failure does not count as this job's");
  const unread = await earlyPassCheck({ call: github({ test: failed }).call, job: "J-5", readReports: reports(null) });
  assert.equal(unread.status, "clear", "unreadable reports never block");
});

test("a test check still running, or not there yet, is pending", async () => {
  assert.equal((await earlyPassCheck({ call: github({ test: { status: "in_progress", conclusion: null } }).call, job: "J-5", readReports: reports(null) })).status, "pending");
  assert.equal((await earlyPassCheck({ call: github({ test: null }).call, job: "J-5", readReports: reports(null) })).status, "pending");
});

const JOBS = parseProductJobs(GRAPH, (p) => (p === PRD_PATH ? PRD : undefined));
const passing = async (store: Awaited<ReturnType<typeof productStore>>, job: string) => {
  for (const [i, j] of ["J-1", "J-2", "J-3", "J-4", job].entries()) {
    const t = `tests/${j}/a.spec.ts`;
    if (!(await store.getNode(t))) await store.addNode({ id: t, graph: "exploration", kind: "test", title: t, payload: { job: j } });
    await store.addEdge({ src: t, dst: j, kind: "proves" });
    for (const checkType of PRODUCT_CHECKS) await store.recordEvidence({ testNode: t, checkType, passed: true, runAt: new Date(Date.UTC(2026, 11, 22, 12, i)), commit: OLD, runLink: RUN });
  }
};

test("the challenge keeps a job whose tests pass unproven and off the frontier, once, until the owner dismisses it", async () => {
  const store = await productStore(JOBS);
  await passing(store, "J-5");
  const now = new Date("2026-12-22T13:00:00Z");
  assert.ok((await provenJobIds(store, PRODUCT_CHECKS, now)).includes("J-5"), "its passing tests alone would prove it");

  const id = await recordEarlyPass(store, { job: "J-5", commit: OLD, runLink: RUN, files: [F1], pr: "https://github.com/tjgionet/tictactoe/pull/9", at: now });
  assert.equal(await recordEarlyPass(store, { job: "J-5", commit: OLD, runLink: RUN, files: [F1], at: now }), id, "one open challenge per job");
  const node = await store.getNode(id);
  assert.equal(node?.status, "open");
  assert.equal(node?.payload?.["challenge"], EARLY_PASS_CHALLENGE);
  assert.match(String(node?.payload?.["missing"]), /passed at aaaaaaa/);
  assert.ok(!(await provenJobIds(store, PRODUCT_CHECKS, now)).includes("J-5"));
  assert.ok(!(await frontierJobs(store, PRODUCT_CHECKS, now)).includes("J-5"));

  const d = await dismissChallenge(store, id, { by: "tjgionet", reason: "J-2 already makes this work; accepted", at: now }, { owner: "tjgionet" });
  assert.ok(d.ok);
  assert.ok((await provenJobIds(store, PRODUCT_CHECKS, now)).includes("J-5"), "accepted: proven by its tests");
});

test("the refusal is the gate's, not the agent's: it does not count toward escalation", () => {
  assert.equal(JOB_WRITER_REFUSALS.testsPassBeforeCode, "tests_pass_before_code");
  assert.ok(!(COUNTED_REFUSALS as readonly string[]).includes(JOB_WRITER_REFUSALS.testsPassBeforeCode));
});

test("the gate asks earlyPass after an implementation's checks pass and before it merges; the CLI records and closes", () => {
  const writer = readFileSync(new URL("../../src/gate/job-writer.ts", import.meta.url), "utf8");
  const asked = writer.indexOf("await o.earlyPass(patch.job");
  assert.ok(asked > writer.indexOf("waiting for a passing check named") && asked < writer.indexOf("await mergePull("), "after the checks, before the merge");
  assert.match(writer.slice(asked, asked + 600), /testsPassBeforeCode/);
  const cli = readFileSync(new URL("../../src/gate/job-apply-cli.ts", import.meta.url), "utf8");
  assert.match(cli, /earlyPass: async \(job, call\) =>/);
  assert.match(cli, /earlyPassCheck\(/);
  const handled = cli.indexOf("JOB_WRITER_REFUSALS.testsPassBeforeCode && earlyPass");
  assert.ok(handled > 0);
  assert.match(cli.slice(handled, handled + 1500), /recordEarlyPass\(store/);
  assert.match(cli.slice(handled, handled + 2000), /closeRefusedPull\(/);
});
