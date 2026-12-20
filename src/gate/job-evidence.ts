// The gate records evidence for a product job whose implementation it merged (PRD-002 J-201, J-202; ADR-0004,
// ADR-0005, ADR-0022). Used twice, with the same checks: right after the gate merges a job's implementation pull
// request (src/gate/job-apply-cli.ts), and to record a job merged before records existed (the backfill,
// src/gate/records-cli.ts evidence). It trusts nothing handed to it but the pull request's number and the job's ID,
// and verifies everything again from GitHub, through the gate app's token for that one product repository:
//   - the job is in the product's graph.md on main;
//   - the pull request was opened by the gate app, targeted main, came from the job's own code branch in the product
//     repository (factory/<job>/code-<digest>), was merged by the gate app, and its merge commit is on main;
//   - it only added or changed files (possibly none), every one a path the job's implementation may change under the anchors the
//     graph gives it (src/build-job/job-patch.ts), so it changed no test;
//   - the job's tests (tests/<job>/*.test.ts or *.spec.ts) are in the head commit it was merged at;
//   - on that head commit every check run completed and none failed, and each of the product's required checks
//     (PRODUCT_CHECK_TYPES: the CI job named `test`) has a successful run;
//   - every job it requires is already proven by the proof query over the product's records.
// Then it records, as one append to the product's records: a "test" node for each of the job's test files, proving
// the job, and for each one an evidence record of the required check's type (integration), passed, with the head
// commit the check ran on, the check run's link and its completion time. That is exactly what the proof query
// (src/proof/proven.ts) reads: the job is proven once every required check type has a passing latest run among its
// proving tests and none failing, and no challenge is open. No model output, report or Status column takes part.
// Recording the same check run again writes nothing. It never reads a pull request's title or body.
// Tests: tests/J-106/job-evidence.test.ts.
import { readPullFiles, readPullMetadata, type GateAppOptions } from "./product-writer.ts";
import { productRecords, RecordsRefusal } from "./product-records.ts";
import { allowedPath, MAX_FILES, TEST_FILE } from "../build-job/job-patch.ts";
import { PRODUCT_CHECKS, PRODUCT_CHECK_TYPES, PRODUCT_OPTIONAL_CHECK_TYPES } from "../build-job/product-jobs.ts";
import { provenJobIds } from "../proof/proven.ts";
import type { Evidence } from "../store/graph-store.ts";

/** The reason codes (ADR-0015), besides RECORDS_REFUSALS. */
export const EVIDENCE_REFUSALS = {
  badRequest: "bad_request",
  unknownJob: "unknown_job",
  notTheGatePr: "not_the_gate_pr",
  notMerged: "not_merged",
  notTheJobsCode: "not_the_jobs_code",
  noTests: "no_tests",
  checkFailed: "check_failed",
  checkMissing: "check_missing",
  requiresUnproven: "requires_unproven",
  noEvidence: "no_evidence",
} as const;

const JOB_ID = /^J-[0-9]{1,6}$/;
const PR_NUMBER = /^[1-9][0-9]{0,8}$/;
const SHA = /^[0-9a-f]{40}$/;
const PASSED = new Set(["success", "neutral", "skipped"]);
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export type EvidenceResult =
  | { ok: true; job: string; recorded: Evidence[]; commit?: string; head: string; mergeCommit: string }
  | { ok: false; reason: string; detail: string };

interface CheckRun { name: string; status: string; conclusion: string | null; html_url?: string; completed_at?: string | null }

/** The latest successful run of the check with that name that has a link and a completion time. */
function latestSuccess(runs: readonly CheckRun[], name: string): CheckRun | undefined {
  return runs
    .filter((r) => r.name === name && r.conclusion === "success" && typeof r.html_url === "string" && !Number.isNaN(Date.parse(r.completed_at ?? "")))
    .sort((a, b) => Date.parse(b.completed_at!) - Date.parse(a.completed_at!))[0];
}

/** The test node for one of a job's test files. */
export const testNodeId = (path: string) => path;

export function jobEvidence(o: GateAppOptions) {
  const records = productRecords(o);

  async function record(req: { repository: string; pr: string; job: string }): Promise<EvidenceResult> {
    const refused = (reason: string, detail: string): EvidenceResult => ({ ok: false, reason, detail });
    if (!JOB_ID.test(req.job)) return refused(EVIDENCE_REFUSALS.badRequest, `${JSON.stringify(req.job)} is not a job ID`);
    if (!PR_NUMBER.test(req.pr)) return refused(EVIDENCE_REFUSALS.badRequest, `${JSON.stringify(req.pr)} is not a pull request number`);
    try {
      const ctx = await records.open(req.repository);
      const { c } = ctx;
      const job = ctx.jobs.find((j) => j.id === req.job);
      if (!job) return refused(EVIDENCE_REFUSALS.unknownJob, `${req.job} is not in ${req.repository}'s graph.md`);

      const bot = await records.botLogin();
      const pr = await readPullMetadata(c, req.pr);
      const not = (detail: string) => refused(EVIDENCE_REFUSALS.notTheGatePr, detail);
      if (pr.user.login !== bot) return not(`opened by ${pr.user.login}, not ${bot}`);
      if (pr.base.ref !== "main") return not(`it targeted ${pr.base.ref}, not main`);
      if (!pr.head.repo || !same(pr.head.repo.full_name, req.repository)) return not("its branch is not in the product repository");
      if (!new RegExp(`^factory/${job.id.toLowerCase()}/code-[0-9a-f]{12}$`).test(pr.head.ref)) {
        return not(`its branch is ${pr.head.ref}, not one of ${job.id}'s code branches (factory/${job.id.toLowerCase()}/code-…)`);
      }
      const head = pr.head.sha;
      const mergeCommit = pr.merge_commit_sha ?? "";
      if (pr.merged !== true || pr.state !== "closed" || !SHA.test(mergeCommit) || !SHA.test(head)) return refused(EVIDENCE_REFUSALS.notMerged, `pull request ${req.pr} is not merged`);
      if (pr.merged_by?.login !== bot) return not(`merged by ${pr.merged_by?.login ?? "no one"}, not ${bot}`);
      const compared = await c.call(`/compare/${mergeCommit}...${ctx.mainSha}`);
      if (!compared.ok) throw new Error(`GitHub refused comparing the merge commit with main (${compared.status})`);
      const status = ((await compared.json()) as { status: string }).status;
      if (status !== "identical" && status !== "ahead") return refused(EVIDENCE_REFUSALS.notMerged, `its merge commit ${mergeCommit} is not on main (${status})`);

      const files = await readPullFiles(c, req.pr);
      // None is allowed: the job's tests already passed on the code main had, and the gate merged its own code
      // pull request unchanged (tictactoe#17). The checks below still decide.
      if (files.length > MAX_FILES) return refused(EVIDENCE_REFUSALS.notTheJobsCode, `it changes ${files.length} files; a job's code is at most ${MAX_FILES}`);
      for (const f of files) {
        if (f.status !== "added" && f.status !== "modified") return refused(EVIDENCE_REFUSALS.notTheJobsCode, `it ${f.status} ${f.filename}; a job's code only adds or changes files`);
        if (!allowedPath(f.filename, "implementation", job.id, job.anchors)) {
          return refused(EVIDENCE_REFUSALS.notTheJobsCode, `${f.filename} is not a path ${job.id}'s code may change (its anchors: ${job.anchors.join(", ") || "none"})`);
        }
      }

      const tree = await c.call(`/git/trees/${head}?recursive=1`);
      if (!tree.ok) throw new Error(`GitHub refused reading the head commit's files (${tree.status})`);
      const listing = (await tree.json()) as { tree: { path: string; type: string }[]; truncated?: boolean };
      if (listing.truncated) throw new Error("the head commit has too many files to list whole");
      const tests = listing.tree.filter((e) => e.type === "blob" && e.path.startsWith(`tests/${job.id}/`) && TEST_FILE.test(e.path)).map((e) => e.path).sort();
      if (tests.length === 0) return refused(EVIDENCE_REFUSALS.noTests, `tests/${job.id}/ has no test file at ${head}`);

      const checksRes = await c.call(`/commits/${head}/check-runs?per_page=100`);
      if (!checksRes.ok) throw new Error(`GitHub refused reading the checks (${checksRes.status})`);
      const runs = ((await checksRes.json()) as { check_runs: CheckRun[] }).check_runs;
      const unfinished = runs.find((r) => r.status !== "completed");
      if (unfinished) return refused(EVIDENCE_REFUSALS.checkMissing, `check ${unfinished.name} has not finished on ${head}`);
      const failed = runs.find((r) => !PASSED.has(r.conclusion ?? ""));
      if (failed) return refused(EVIDENCE_REFUSALS.checkFailed, `check ${failed.name} ended ${failed.conclusion} on ${head}`);

      const evidence: Evidence[] = [];
      const checks = [...Object.entries(PRODUCT_CHECK_TYPES).map(([n, t]) => [n, t, true] as const),
        ...Object.entries(PRODUCT_OPTIONAL_CHECK_TYPES).map(([n, t]) => [n, t, false] as const)];
      for (const [name, checkType, required] of checks) {
        const passing = latestSuccess(runs, name);
        if (!passing && !required) continue;
        if (!passing) return refused(EVIDENCE_REFUSALS.checkMissing, `no successful check named ${name} on ${head}`);
        for (const path of tests) {
          evidence.push({
            testNode: testNodeId(path), checkType, passed: true, runAt: new Date(passing.completed_at!), commit: head, runLink: passing.html_url!,
            summary: `${name} passed on ${head}; ${req.repository}#${req.pr} merged to main as ${mergeCommit}`,
          });
        }
      }

      const appended = await records.append(ctx, `${job.id}: evidence from ${req.repository}#${req.pr} at ${head}`, async (store) => {
        const proven = new Set(await provenJobIds(store, PRODUCT_CHECKS, o.now()));
        const missing = job.requires.filter((r) => !proven.has(r));
        if (missing.length > 0) return refused(EVIDENCE_REFUSALS.requiresUnproven, `${job.id} requires ${missing.join(", ")}, not proven yet`);
        const recorded: Evidence[] = [];
        for (const ev of evidence) {
          const node = await store.getNode(ev.testNode);
          if (!node) {
            await store.addNode({ id: ev.testNode, graph: "exploration", kind: "test", title: ev.testNode, payload: { job: job.id } });
          } else if (node.kind !== "test") {
            throw new RecordsRefusal(EVIDENCE_REFUSALS.notTheJobsCode, `${ev.testNode} is already a ${node.kind} in the records`);
          }
          if (!(await store.listEdges({ kind: "proves", src: ev.testNode, dst: job.id })).length) await store.addEdge({ src: ev.testNode, dst: job.id, kind: "proves" });
          const seen = (await store.listEvidence(ev.testNode)).some((e) => e.checkType === ev.checkType && e.runLink === ev.runLink && e.commit === ev.commit);
          if (seen) continue;
          await store.recordEvidence(ev);
          recorded.push(ev);
        }
        return { ok: true as const, recorded };
      });
      if (!appended.result.ok) return appended.result;
      return { ok: true, job: job.id, recorded: appended.result.recorded, head, mergeCommit, ...(appended.commit ? { commit: appended.commit } : {}) };
    } catch (e) {
      if (e instanceof RecordsRefusal) return refused(e.reason, e.message);
      throw e;
    }
  }

  /**
   * Backfill (ADR-0027, J-108): records a passing `typecheck` run on main's head as `type_check` evidence for a job
   * the gate already recorded evidence for, one record per test file of the job there.
   */
  async function recordMainTypecheck(req: { repository: string; job: string }):
    Promise<{ ok: true; job: string; recorded: Evidence[]; head: string; commit?: string } | { ok: false; reason: string; detail: string }> {
    const refused = (reason: string, detail: string) => ({ ok: false as const, reason, detail });
    if (!JOB_ID.test(req.job)) return refused(EVIDENCE_REFUSALS.badRequest, `${JSON.stringify(req.job)} is not a job ID`);
    const [name, checkType] = Object.entries(PRODUCT_OPTIONAL_CHECK_TYPES)[0]!;
    try {
      const ctx = await records.open(req.repository);
      const { c } = ctx;
      const job = ctx.jobs.find((j) => j.id === req.job);
      if (!job) return refused(EVIDENCE_REFUSALS.unknownJob, `${req.job} is not in ${req.repository}'s graph.md`);
      const head = ctx.mainSha;

      const tree = await c.call(`/git/trees/${head}?recursive=1`);
      if (!tree.ok) throw new Error(`GitHub refused reading main's files (${tree.status})`);
      const listing = (await tree.json()) as { tree: { path: string; type: string }[]; truncated?: boolean };
      if (listing.truncated) throw new Error("main has too many files to list whole");
      const tests = listing.tree.filter((e) => e.type === "blob" && e.path.startsWith(`tests/${job.id}/`) && TEST_FILE.test(e.path)).map((e) => e.path).sort();
      if (tests.length === 0) return refused(EVIDENCE_REFUSALS.noTests, `tests/${job.id}/ has no test file on main at ${head}`);

      const checksRes = await c.call(`/commits/${head}/check-runs?per_page=100`);
      if (!checksRes.ok) throw new Error(`GitHub refused reading the checks (${checksRes.status})`);
      const runs = ((await checksRes.json()) as { check_runs: CheckRun[] }).check_runs;
      const unfinished = runs.find((r) => r.status !== "completed");
      if (unfinished) return refused(EVIDENCE_REFUSALS.checkMissing, `check ${unfinished.name} has not finished on ${head}`);
      const failed = runs.find((r) => !PASSED.has(r.conclusion ?? ""));
      if (failed) return refused(EVIDENCE_REFUSALS.checkFailed, `check ${failed.name} ended ${failed.conclusion} on ${head}`);
      const passing = latestSuccess(runs, name!);
      if (!passing) return refused(EVIDENCE_REFUSALS.checkMissing, `no successful check named ${name} on main at ${head}`);

      const appended = await records.append(ctx, `${job.id}: ${checkType} evidence from main at ${head}`, async (store) => {
        const merged = await Promise.all(tests.map(async (t) => (await store.listEvidence(testNodeId(t))).some((e) => e.checkType === "integration" && e.passed)));
        if (!merged.some(Boolean)) return refused(EVIDENCE_REFUSALS.noEvidence, `${job.id} has no evidence from a merge by the gate yet; record that first`);
        const recorded: Evidence[] = [];
        for (const path of tests) {
          const node = await store.getNode(testNodeId(path));
          if (!node) {
            await store.addNode({ id: testNodeId(path), graph: "exploration", kind: "test", title: path, payload: { job: job.id } });
          } else if (node.kind !== "test") {
            throw new RecordsRefusal(EVIDENCE_REFUSALS.notTheJobsCode, `${path} is already a ${node.kind} in the records`);
          }
          if (!(await store.listEdges({ kind: "proves", src: testNodeId(path), dst: job.id })).length) await store.addEdge({ src: testNodeId(path), dst: job.id, kind: "proves" });
          const ev: Evidence = {
            testNode: testNodeId(path), checkType: checkType!, passed: true, runAt: new Date(passing.completed_at!), commit: head, runLink: passing.html_url!,
            summary: `${name} passed on main at ${head}`,
          };
          if ((await store.listEvidence(ev.testNode)).some((e) => e.checkType === ev.checkType && e.runLink === ev.runLink && e.commit === ev.commit)) continue;
          await store.recordEvidence(ev);
          recorded.push(ev);
        }
        return { ok: true as const, recorded };
      });
      if (!appended.result.ok) return appended.result;
      return { ok: true, job: job.id, recorded: appended.result.recorded, head, ...(appended.commit ? { commit: appended.commit } : {}) };
    } catch (e) {
      if (e instanceof RecordsRefusal) return refused(e.reason, e.message);
      throw e;
    }
  }

  return { record, recordMainTypecheck };
}
