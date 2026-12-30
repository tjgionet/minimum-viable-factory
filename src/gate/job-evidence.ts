// The gate records evidence for a product job whose implementation it merged (PRD-001 J-201, J-202; ADR-0004,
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
//     (PRODUCT_CHECK_TYPES: the CI jobs named `test` and `typecheck`, ADR-0027) has a successful run;
//   - every job it requires is already proven by the proof query over the product's records.
// Then it records, as one append to the product's records: a "test" node for each of the job's test files, proving
// the job, and for each one an evidence record of the required check's type (integration), passed, with the head
// commit the check ran on, the check run's link and its completion time. That is exactly what the proof query
// (src/proof/proven.ts) reads: the job is proven once every required check type has a passing latest run among its
// proving tests and none failing, and no challenge is open. No model output, report or Status column takes part.
// Recording the same check run again writes nothing. It never reads a pull request's title or body.
// Tests: tests/J-106/job-evidence.test.ts.
import { testCriteria } from "../planning/criteria.ts";
import { recordDelivery } from "../store/deliveries.ts";
import { ASKED_CHECKS, runMandateChecks, type CheckResult, type EnterpriseMandate, type ProductFile } from "../enterprise/mandates.ts";
import { readPullFiles, readPullMetadata, type GateAppOptions } from "./product-writer.ts";
import { productRecords, RecordsRefusal } from "./product-records.ts";
import { allowedPath, MAX_FILES, TEST_FILE } from "../build-job/job-patch.ts";
import { PRODUCT_CHECKS, PRODUCT_CHECK_TYPES } from "../build-job/product-jobs.ts";
import { provenJobIds } from "../proof/proven.ts";
import type { Evidence } from "../store/graph-store.ts";
import { browserResults, browserTestResults, mainEvidence, typeErrorFiles, unitResults, maySkip, notRun } from "./main-reports.ts";
import { testedAs } from "./same-tree.ts";
import { heldTests } from "../store/held-tests.ts";
import { FACT_CAPS, failingTests } from "./attempt-fact.ts";
import { openRegressions, REGRESSION_FINDING } from "../store/regressions.ts";
import { randomUUID } from "node:crypto";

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

/** The criteria whose check is asked of something outside the product. */
const mandatesAsking = (mandates: readonly EnterpriseMandate[]): string[] => mandates.flatMap((m) => m.criteria.filter((c) => ASKED_CHECKS.has(c.check)).map((c) => c.id));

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
      // J-219: accepted tests that waited for this code come with it.
      const withTests = (await heldTests(await records.store(ctx))).has(job.id);
      const code = files.filter((f) => !(withTests && f.status === "added" && f.filename.startsWith(`tests/${job.id}/`)));
      if (code.length > MAX_FILES) return refused(EVIDENCE_REFUSALS.notTheJobsCode, `it changes ${code.length} files; a job's code is at most ${MAX_FILES}`);
      for (const f of code) {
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
      // J-133: the criteria each test file's tests name at the commit.
      const named = await namedTests(c, tests, head);
      for (const [name, checkType] of Object.entries(PRODUCT_CHECK_TYPES)) {
        const passing = latestSuccess(runs, name);
        if (!passing) return refused(EVIDENCE_REFUSALS.checkMissing, `no successful check named ${name} on ${head}`);
        for (const path of tests) {
          // J-188: no report is read here, so a file that can skip a test waits for main's own run.
          const passed = checkType !== "integration" || !maySkip(named.texts.get(path) ?? "");
          evidence.push({
            testNode: testNodeId(path), checkType, passed, runAt: new Date(passing.completed_at!), commit: head, runLink: passing.html_url!,
            ...(checkType === "integration" && named.criteria.has(path) ? { criteria: named.criteria.get(path)!, tests: named.tests.get(path)!.filter((t) => t.criteria.length > 0).map((t) => ({ ...t, passed })) } : {}),
            summary: `${name} passed on ${head}${passed ? "" : ", but this file can skip a test"}; ${req.repository}#${req.pr} merged to main as ${mergeCommit}`,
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
        // J-147 (ADR-0047 point 3): the code pull request is the job's final delivery.
        await recordDelivery(store, { stage: "implementation", job: job.id, pr: `https://github.com/${req.repository}/pull/${req.pr}`, mergedAt: o.now() });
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
    const [name, checkType] = Object.entries(PRODUCT_CHECK_TYPES).find(([, t]) => t === "type_check")!;
    try {
      const ctx = await records.open(req.repository);
      const { c } = ctx;
      const job = ctx.jobs.find((j) => j.id === req.job);
      if (!job) return refused(EVIDENCE_REFUSALS.unknownJob, `${req.job} is not in ${req.repository}'s graph.md`);
      const head = ctx.mainSha;

      const tree = await c.call(`/git/trees/${head}?recursive=1`);
      if (!tree.ok) throw new Error(`GitHub refused reading main's files (${tree.status})`);
      const listing = (await tree.json()) as { tree: { path: string; type: string; size?: number }[]; truncated?: boolean };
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

  /**
   * J-111 (ADR-0032): records one CI run on the product's main as evidence for every job's test files, per file, and
   * opens a regression finding for each job it leaves unproven that was proven before; closes the open ones of jobs it
   * proves again. The test report is read for skipped tests (J-188), and a report never turns a failed check into a pass: a failed check whose
   * reports name no failing file fails every file. Nothing is written while either check is missing or unfinished.
   */
  async function recordMain(req: { repository: string; readReports: ReadReports; mandates?: readonly EnterpriseMandate[];
    /** J-263: asks npm about the product's packages; throws when it cannot. Without it, they are not checked. */
    packages?: (files: readonly ProductFile[]) => Promise<CheckResult> }): Promise<MainResult> {
    const refused = (reason: string, detail: string) => ({ ok: false as const, reason, detail });
    try {
      const ctx = await records.open(req.repository);
      const { c } = ctx;
      const head = ctx.mainSha;

      const tree = await c.call(`/git/trees/${head}?recursive=1`);
      if (!tree.ok) throw new Error(`GitHub refused reading main's files (${tree.status})`);
      const listing = (await tree.json()) as { tree: { path: string; type: string }[]; truncated?: boolean };
      if (listing.truncated) throw new Error("main has too many files to list whole");
      const testFiles = listing.tree.filter((e) => e.type === "blob" && /^tests\/J-[0-9]{1,6}\//.test(e.path) && TEST_FILE.test(e.path)).map((e) => e.path);

      const checksAt = async (commit: string) => {
        const checksRes = await c.call(`/commits/${commit}/check-runs?per_page=100`);
        if (!checksRes.ok) throw new Error(`GitHub refused reading the checks (${checksRes.status})`);
        return ((await checksRes.json()) as { check_runs: CheckRun[] }).check_runs;
      };
      let runs = await checksAt(head);
      if (!Object.keys(PRODUCT_CHECK_TYPES).every((name) => { const n = runs.filter((r) => r.name === name); return n.length > 0 && n.every((r) => r.status === "completed"); })) {
        // J-217: the merged pull request's run, if it tested exactly these files. Main's own is recorded by the sweep.
        const tested = await testedAs((path) => c.call(path), head);
        if (tested !== undefined) runs = await checksAt(tested);
      }
      const latest: Record<string, CheckRun> = {};
      for (const name of Object.keys(PRODUCT_CHECK_TYPES)) {
        const named = runs.filter((r) => r.name === name);
        if (named.some((r) => r.status !== "completed")) return refused(EVIDENCE_REFUSALS.checkMissing, `check ${name} has not finished on main at ${head}`);
        const done = named
          .filter((r) => typeof r.html_url === "string" && !Number.isNaN(Date.parse(r.completed_at ?? "")))
          .sort((a, b) => Date.parse(b.completed_at!) - Date.parse(a.completed_at!))[0];
        if (!done) return refused(EVIDENCE_REFUSALS.checkMissing, `no finished check named ${name} on main at ${head}`);
        latest[name] = done;
      }
      const [testName, typeName] = [Object.entries(PRODUCT_CHECK_TYPES).find(([, t]) => t === "integration")![0], Object.entries(PRODUCT_CHECK_TYPES).find(([, t]) => t === "type_check")![0]];
      const t = latest[testName]!;
      const k = latest[typeName]!;
      // J-188: a check that was skipped did not run, and is not a pass.
      const tPassed = t.conclusion === "success";
      const kPassed = k.conclusion === "success";

      let unit: Map<string, boolean> | undefined;
      let browser: Map<string, boolean> | undefined;
      let browserTests: Map<string, Map<string, boolean>> | undefined;
      const report = await req.readReports(t.html_url!, "test-report");
      if (!tPassed) {
        const r = report;
        if (r.ok) {
          unit = r.files["unit.txt"] !== undefined ? unitResults(r.files["unit.txt"]) : undefined;
          browser = r.files["playwright.json"] !== undefined ? browserResults(r.files["playwright.json"]) : undefined;
          browserTests = r.files["playwright.json"] !== undefined ? browserTestResults(r.files["playwright.json"]) : undefined;
          const namesAFailure = [...(unit?.values() ?? []), ...(browser?.values() ?? [])].some((v) => !v);
          if (!namesAFailure) { unit = undefined; browser = undefined; browserTests = undefined; }
        }
      }
      const failures = !tPassed && report.ok && report.files["playwright.json"] !== undefined ? failingTests(report.files["playwright.json"]) ?? [] : [];
      let errors: Set<string> | undefined;
      if (!kPassed) {
        const r = await req.readReports(k.html_url!, "typecheck-report");
        if (r.ok && r.files["typecheck.txt"] !== undefined) {
          errors = typeErrorFiles(r.files["typecheck.txt"]);
          if (errors.size === 0) errors = undefined;
        }
      }

      const named = await namedTests(c, testFiles, head);
      const evidence = mainEvidence({
        jobs: ctx.jobs, testFiles, commit: head, criteria: named.criteria, tests: named.tests,
        test: { passed: tPassed, link: t.html_url!, at: new Date(t.completed_at!), ...(unit ? { unit } : {}), ...(browser ? { browser } : {}), ...(browserTests ? { browserTests } : {}),
          notRun: notRun(testFiles.map((path) => ({ path, text: named.texts.get(path) ?? "" })), report.ok ? report.files["playwright.json"] : undefined) },
        typecheck: { passed: kPassed, link: k.html_url!, at: new Date(k.completed_at!), ...(errors ? { errors } : {}) },
      });
      const jobOf = (path: string) => /^tests\/(J-[0-9]{1,6})\//.exec(path)?.[1] ?? ""; // none for a mandate's check

      // J-137 (ADR-0047 point 5): each enterprise mandate's criteria are checked over main's text files, as "static"
      // evidence on a test node per criterion.
      const mandateEvidence: Evidence[] = [];
      // J-263: npm's answer can change while the code does not, so it is asked each time and recorded when it is another one.
      const askedOf = new Set(mandatesAsking(req.mandates ?? []));
      let noAnswer: string | undefined;
      if (req.mandates && req.mandates.length > 0) {
        const textFiles = listing.tree.filter((e) => e.type === "blob" && ((e as { size?: number }).size ?? 0) < 512 * 1024 && !/\.(png|jpe?g|gif|ico|webp|woff2?|ttf|zip|gz|pdf)$/i.test(e.path));
        const files: { path: string; text: string }[] = [];
        for (const e of textFiles) {
          const r = await c.read(e.path, head);
          if (r) files.push({ path: e.path, text: r.text });
        }
        const asked = new Map<string, CheckResult>();
        if (req.packages !== undefined && askedOf.size > 0) {
          try { asked.set("packages-verified", await req.packages(files)); } catch (e) {
            noAnswer = (e as Error).message;
            asked.set("packages-verified", { passed: false, detail: `npm could not be asked, so nothing new is taken as checked: ${noAnswer}` });
          }
        }
        for (const r of runMandateChecks(req.mandates, files, asked)) {
          mandateEvidence.push({ testNode: `enterprise/${r.criterion}`, checkType: "static", passed: r.passed, runAt: askedOf.has(r.criterion) ? o.now() : new Date(t.completed_at!), commit: head, runLink: t.html_url!, criteria: [r.criterion],
            summary: `${r.mandate}: ${r.detail}`.slice(0, 500) });
        }
      }

      const appended = await records.append(ctx, `evidence from main at ${head}`, async (store) => {
        const before = new Set(await provenJobIds(store, PRODUCT_CHECKS, o.now()));
        const recorded: Evidence[] = [];
        for (const ev of mandateEvidence) {
          const here = (await store.listEvidence(ev.testNode)).filter((e) => e.checkType === ev.checkType && e.commit === ev.commit).sort((a, b) => a.runAt.getTime() - b.runAt.getTime()).at(-1);
          if (here !== undefined && (!askedOf.has(ev.criteria![0]!) || noAnswer !== undefined || here.passed === ev.passed)) continue;
          if (!(await store.getNode(ev.testNode))) await store.addNode({ id: ev.testNode, graph: "exploration", kind: "test", title: ev.testNode, payload: { mandate: ev.testNode.slice("enterprise/".length).replace(/-C[0-9]+$/, "") } });
          await store.recordEvidence(ev);
          recorded.push(ev);
        }
        for (const ev of evidence) {
          const seen = (await store.listEvidence(ev.testNode)).some((e) => e.checkType === ev.checkType && e.runLink === ev.runLink && e.commit === ev.commit);
          if (seen) continue;
          const job = jobOf(ev.testNode);
          const node = await store.getNode(ev.testNode);
          if (!node) {
            await store.addNode({ id: ev.testNode, graph: "exploration", kind: "test", title: ev.testNode, payload: { job } });
          } else if (node.kind !== "test") {
            throw new RecordsRefusal(EVIDENCE_REFUSALS.notTheJobsCode, `${ev.testNode} is already a ${node.kind} in the records`);
          }
          if (!(await store.listEdges({ kind: "proves", src: ev.testNode, dst: job })).length) await store.addEdge({ src: ev.testNode, dst: job, kind: "proves" });
          await store.recordEvidence(ev);
          recorded.push(ev);
        }
        // A test file gone from main proves nothing, and proves again when it is back (the kit leaves superseded items out).
        const onMain = new Set(testFiles);
        const known = new Set(ctx.jobs.map((j) => j.id));
        let statusChanged = false;
        for (const node of await store.listNodes({ graph: "exploration", kind: "test" })) {
          const job = (node.payload as { job?: unknown } | undefined)?.job;
          if (typeof job !== "string" || !known.has(job)) continue;
          const want = onMain.has(node.id) ? "open" : "superseded";
          if (node.status === want || (want === "open" && node.status !== "superseded")) continue;
          await store.setStatus(node.id, want);
          statusChanged = true;
        }
        if (recorded.length === 0 && !statusChanged) return { recorded, regressions: [] as string[], resolved: [] as string[] };
        const after = new Set(await provenJobIds(store, PRODUCT_CHECKS, o.now()));
        const open = await openRegressions(store);
        const regressions = [...before].filter((j) => !after.has(j)).sort();
        for (const job of regressions) {
          const failing = recorded.filter((e) => !e.passed && jobOf(e.testNode) === job);
          // J-225: what the tests said, for whoever looks for the fault: the names of the files alone do not tell it.
          const said = failures.filter((f) => f.message !== "" && failing.some((e) => e.testNode === f.file)).slice(0, FACT_CAPS.tests);
          await store.addNode({
            id: randomUUID(), graph: "exploration", kind: REGRESSION_FINDING, title: `${job} is no longer proven at ${head.slice(0, 7)}`,
            payload: { job, commit: head, runLink: failing[0]?.runLink ?? t.html_url!, failing: [...new Set(failing.map((e) => e.testNode))].sort(), ...(said.length > 0 ? { tests: said } : {}) },
          });
        }
        const resolved: string[] = [];
        for (const f of open) {
          const job = (f.payload as { job?: unknown } | undefined)?.job;
          if (typeof job === "string" && after.has(job)) {
            await store.setStatus(f.id, "superseded");
            if (!resolved.includes(job)) resolved.push(job);
          }
        }
        return { recorded, regressions, resolved: resolved.sort() };
      });
      return { ok: true, head, ...appended.result, ...(appended.commit ? { commit: appended.commit } : {}) };
    } catch (e) {
      if (e instanceof RecordsRefusal) return refused(e.reason, e.message);
      throw e;
    }
  }

  return { record, recordMainTypecheck, recordMain };
}

/**
 * J-133, J-134 (ADR-0042 point 1): each test file's named criteria at a commit, in order and once each, and its named
 * tests with the criteria each names. A file that names none is left out of criteria: its records keep the rule from
 * before J-133, and the gap list shows it.
 */
async function namedTests(c: { read(path: string, ref: string): Promise<{ text: string } | undefined> }, paths: readonly string[], sha: string):
  Promise<{ criteria: Map<string, string[]>; tests: Map<string, { name: string; criteria: string[] }[]>; texts: Map<string, string> }> {
  const criteria = new Map<string, string[]>();
  const tests = new Map<string, { name: string; criteria: string[] }[]>();
  const texts = new Map<string, string>();
  for (const path of paths) {
    const text = (await c.read(path, sha))?.text ?? "";
    texts.set(path, text);
    const named = testCriteria(text);
    tests.set(path, named);
    const ids = [...new Set(named.flatMap((t) => t.criteria))];
    if (ids.length > 0) criteria.set(path, ids);
  }
  return { criteria, tests, texts };
}

/** Reads a run's per-file report artifact (the gate app cannot: the workflow's own token does, for a public product). */
export type ReadReports = (runLink: string, artifact: "test-report" | "typecheck-report") =>
  Promise<{ ok: true; files: Record<string, string> } | { ok: false; detail: string }>;

export type MainResult =
  | { ok: true; head: string; recorded: Evidence[]; regressions: string[]; resolved: string[]; commit?: string }
  | { ok: false; reason: string; detail: string };
