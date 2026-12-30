// J-106 slice: the gate writes one job's tests, then its implementation, into the product repository through the gate
// GitHub App (ADR-0022 point 6, ADR-0023 point 5, ADR-0004, ADR-0005, H3). It trusts nothing the agent job hands it:
// before it writes, and again before it merges, it checks the patch against what it reads itself from the product's
// main: main is still the commit the patch was built on; the job is in graph.md and on top of the frontier, computed
// from the graph and the product's records (src/store/github-records.ts), so a proven job is never built again; every
// path is one the stage may change, under the anchors graph.md gives the job; and the job's tests are not on main yet
// (tests stage, so locked tests are never replaced) or are already there (implementation stage, so tests come first).
// Each patch is one pull request on its own factory/ branch. The gate merges only that pull request, opened by its own
// app, still exactly the patch, at the head commit it checked:
//   tests:           merged without waiting for the product's checks, which fail until the job's code exists
//                    (AGENTS.md, Bootstrapping).
//   implementation:  merged only when every check on its head has passed and one of them is named `test`. No checks
//                    at all is not enough.
// Like the product owner's writer, it never reads a pull request's title or body. Every write uses a token limited
// to the one product repository. Tests: tests/J-106/job-writer.test.ts.
import type { EarlyPass } from "./early-pass.ts";
import { createHash } from "node:crypto";
import { testsHash } from "./attempt-fact.ts";
import { ownErrors } from "./tests-type-check.ts";
import { mergeLock } from "./merge-lock.ts";
import { heldTests } from "../store/held-tests.ts";
import {
  gateAppClient, mergePull, readCheckRuns, readPullFiles, readPullMetadata, type GateAppOptions, type MergeResult, type RepositoryClient,
} from "./product-writer.ts";
import { checkJobPatch, jobBranch, type JobPatch } from "../build-job/job-patch.ts";
import { nextProductJob, parseProductJobs, jobFilePaths, prdFiles, productCriteriaOf, productStore, PRODUCT_CHECK_TYPES } from "../build-job/product-jobs.ts";
import { readRecords } from "../store/github-records.ts";

/** The reason codes (ADR-0015). */
export const JOB_WRITER_REFUSALS = {
  installedOnFactory: "installed_on_factory",
  allRepositories: "installed_on_all_repositories",
  badPatch: "bad_patch",
  mainMoved: "main_moved",
  badProductGraph: "bad_product_graph",
  unknownJob: "unknown_job",
  notOnFrontier: "not_on_frontier",
  testsLocked: "tests_locked",
  noTests: "no_tests_yet",
  notTheGatePr: "not_the_gate_pr",
  checkFailed: "check_failed",
  mergeRefused: "merge_refused",
  /** J-122 (ADR-0039): the job's tests passed before its code, so no code is merged; the owner decides. */
  testsPassBeforeCode: "tests_pass_before_code",
  /** J-219 (ADR-0054 point 5): main moved, and the job no longer fits it. It is built again, and this is not a try. */
  clash: "clash",
  /** J-251: every check passed, and the caller merges it later, once its own tests ran again and again. */
  mergesLater: "merges_later",
  /** J-251: one of the job's own tests both passed and failed on its code. Its tests are written again. */
  ownTestsRandom: "own_tests_random",
} as const;
export type JobWriterRefusal = (typeof JOB_WRITER_REFUSALS)[keyof typeof JOB_WRITER_REFUSALS];

/** The check an implementation needs among its passing checks: the product's tests (its CI job named `test`). */
export const REQUIRED_CHECK = "test";
const PR_URL = /^https:\/\/github\.com\/([A-Za-z0-9-]+\/[A-Za-z0-9._-]+)\/pull\/([0-9]{1,9})$/;
const PASSED = new Set(["success", "neutral", "skipped"]);
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const sha256Hex = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");

class Refusal extends Error {
  readonly reason: JobWriterRefusal;
  constructor(reason: JobWriterRefusal, detail: string) {
    super(`${reason}: ${detail}`);
    this.reason = reason;
  }
}

/** The files under a folder at a commit, with their text. */
export async function filesUnder(c: RepositoryClient, dir: string, commit: string): Promise<{ path: string; content: string }[]> {
  const res = await c.call(`/git/trees/${commit}?recursive=1`);
  if (!res.ok) throw new Error(`GitHub refused reading the files at ${commit} (${res.status})`);
  const listing = (await res.json()) as { tree: { path: string; type: string }[]; truncated?: boolean };
  if (listing.truncated) throw new Error(`${commit} has too many files to list whole`);
  const out: { path: string; content: string }[] = [];
  for (const e of listing.tree) if (e.type === "blob" && e.path.startsWith(`${dir}/`)) out.push({ path: e.path, content: (await c.read(e.path, commit))!.text });
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

export function jobWriter(o: GateAppOptions & {
  /** J-122 (ADR-0039): whether the job's tests passed where they were added, before its code; asked before a merge. */
  earlyPass?: (job: string, call: (path: string) => Promise<Response>) => Promise<EarlyPass>;
  /**
   * J-219 (ADR-0054 points 3 and 4): given, a job's tests and code reach main in one merge. Accepted tests stay at their pull
   * request's commit, and the code's pull request carries them. When main has moved, it is taken in and tested again.
   */
  whole?: { /** Called with the pull request whenever main was taken in, for the checks that the gate posts itself. */ updated(prUrl: string): Promise<void | { refused: string; detail: string }>; wait?(ms: number): Promise<void> };
  /** J-251: stop where the code would be merged. */
  mergesLater?: boolean;
  /** J-240: the type check's report behind a check's link. Given, a job's tests are accepted only once their own files pass it. */
  readTypecheck?(link: string): Promise<{ ok: true; text: string } | { ok: false; detail: string }>;
}) {
  /** The commits this gate has checked or made itself, by pull request. */
  const known = new Map<string, { head: string; updated: boolean }>();
  const { granted, repositoryClient, botLogin } = gateAppClient(o);

  /** Everything the gate checks against the product's main, before it writes and again before it merges. */
  async function check(patch: JobPatch): Promise<{ c: RepositoryClient; branch: string; main: string; held: { commit: string; files: { path: string; content: string }[] } | undefined }> {
    const g = await granted();
    if (!g.ok) throw new Refusal(g.reason as JobWriterRefusal, g.detail);
    // First everything but the paths (with no anchors, every implementation path is refused): the repository, the
    // job's ID, the stage and the base, which the reads below use. The paths are checked once the anchors are read.
    const structural = checkJobPatch(patch, { factoryRepository: o.factoryRepository, granted: g.repositories, anchors: [] });
    if (!structural.ok && structural.reason !== "path_not_allowed") throw new Refusal(JOB_WRITER_REFUSALS.badPatch, `${structural.reason}: ${structural.detail}`);
    const c = await repositoryClient(patch.repository);

    const main = await c.call("/git/ref/heads/main");
    if (!main.ok) throw new Error(`GitHub refused reading main (${main.status})`);
    const head = ((await main.json()) as { object: { sha: string } }).object.sha;
    // J-219: main may have moved on from the commit the patch was built on, never anywhere else.
    const since = head === patch.baseSha || o.whole === undefined ? undefined : await c.call(`/compare/${patch.baseSha}...${head}`);
    const ahead = since?.ok === true && ((await since.json()) as { status: string }).status === "ahead";
    if (head !== patch.baseSha && !ahead) throw new Refusal(JOB_WRITER_REFUSALS.mainMoved, `${patch.repository}'s main is ${head}, not ${patch.baseSha}, which the patch was built on; build it again`);

    const graph = await c.read("graph.md", patch.baseSha);
    if (graph === undefined) throw new Refusal(JOB_WRITER_REFUSALS.badProductGraph, `${patch.repository} has no graph.md`);
    let jobs;
    try {
      const prds = new Map<string, string | undefined>();
      for (const path of prdFiles(graph.text)) prds.set(path, (await c.read(path, patch.baseSha))?.text);
      for (const path of jobFilePaths(graph.text, prds.values())) prds.set(path, (await c.read(path, patch.baseSha))?.text);
      jobs = parseProductJobs(graph.text, (p) => prds.get(p));
    } catch (e) {
      throw new Refusal(JOB_WRITER_REFUSALS.badProductGraph, (e as Error).message);
    }
    const job = jobs.find((j) => j.id === patch.job);
    if (!job) throw new Refusal(JOB_WRITER_REFUSALS.unknownJob, `${patch.job} is not in ${patch.repository}'s graph.md`);
    const records = await readRecords(c.call);
    // J-220 (ADR-0054 point 2): any job on the frontier may be built beside the others.
    let ready: boolean, top: string | undefined;
    try {
      ready = (await nextProductJob(jobs, o.now(), (f) => records.texts.get(f), undefined, patch.job)) !== undefined;
      if (!ready) top = (await nextProductJob(jobs, o.now(), (f) => records.texts.get(f)))?.job.id;
    } catch (e) {
      throw new Refusal(JOB_WRITER_REFUSALS.badProductGraph, `the product's records: ${(e as Error).message}`);
    }
    if (!ready) throw new Refusal(JOB_WRITER_REFUSALS.notOnFrontier, `${patch.job} is not on the frontier (${top ?? "none"} is)`);

    const checked = checkJobPatch(patch, { factoryRepository: o.factoryRepository, granted: g.repositories, anchors: job.anchors, criteria: job.pursues ?? job.criteria.map((_, i) => `${job.id}#${i + 1}`), ...(productCriteriaOf(jobs).length > 0 ? { productCriteria: productCriteriaOf(jobs) } : {}) });
    if (!checked.ok) throw new Refusal(JOB_WRITER_REFUSALS.badPatch, `${checked.reason}: ${checked.detail}`);

    const tests = await c.call(`${c.contentsPath(`tests/${patch.job}`)}?ref=${patch.baseSha}`);
    if (tests.status !== 404 && !tests.ok) throw new Error(`GitHub refused reading tests/${patch.job} (${tests.status})`);
    const testsOnMain = tests.ok;
    if (patch.stage === "tests" && testsOnMain) throw new Refusal(JOB_WRITER_REFUSALS.testsLocked, `tests/${patch.job}/ is already on main, and locked (ADR-0005)`);
    let held;
    if (!testsOnMain && o.whole !== undefined) {
      const store = await productStore(jobs, (f) => records.texts.get(f));
      const h = (await heldTests(store)).get(patch.job);
      if (h !== undefined && patch.stage === "tests") throw new Refusal(JOB_WRITER_REFUSALS.testsLocked, `${patch.job}'s tests are already accepted (${h.pr}), and locked (ADR-0005)`);
      if (h !== undefined) {
        const files = await filesUnder(c, `tests/${patch.job}`, h.commit);
        if (testsHash(files) !== h.sha256) throw new Refusal(JOB_WRITER_REFUSALS.badProductGraph, `${patch.job}'s tests at ${h.commit} are not the ones that were accepted`);
        held = { commit: h.commit, files };
      }
    }
    if (patch.stage === "implementation" && !testsOnMain && held === undefined) throw new Refusal(JOB_WRITER_REFUSALS.noTests, `tests/${patch.job}/ is not on main; tests come before code (ADR-0005)`);
    return { c, branch: jobBranch(patch, sha256Hex), main: head, held };
  }

  async function apply(patch: JobPatch): Promise<string> {
    const { c, branch, held } = await check(patch);
    const made = await c.call("/git/refs", { method: "POST", body: { ref: `refs/heads/${branch}`, sha: patch.baseSha } });
    if (!made.ok) throw new Error(`GitHub refused creating ${branch} (${made.status}); a branch left by an earlier attempt is never reused`);
    for (const f of [...(held?.files ?? []), ...patch.files]) {
      const existing = await c.read(f.path, patch.baseSha);
      const body: Record<string, unknown> = { message: `${patch.title}: ${f.path}`, content: Buffer.from(f.content, "utf8").toString("base64"), branch };
      if (existing !== undefined) body.sha = existing.sha;
      const res = await c.call(c.contentsPath(f.path), { method: "PUT", body });
      if (!res.ok) throw new Error(`GitHub refused writing ${f.path} (${res.status})`);
    }
    const what = patch.stage === "tests"
      ? `The tests for ${patch.job}, written by the factory's testing agent and checked by code. ${o.whole === undefined ? "The gate merges them without waiting for the checks, which fail until" : "They reach main with the job's code, in its pull request: the checks here fail until"} ${patch.job}'s code exists. Once ${o.whole === undefined ? "merged" : "accepted"} they are locked.`
      : `The implementation of ${patch.job}, written by the factory's implementation worker and checked by code. It changes no test${held === undefined ? "" : `; the job's tests, accepted at ${held.commit}, come with it unchanged`}. The gate merges it only once every check has passed, including \`${REQUIRED_CHECK}\`.`;
    const pr = await c.call("/pulls", { method: "POST", body: { title: patch.title, head: branch, base: "main", body: what } });
    if (!pr.ok) throw new Error(`GitHub refused opening the pull request (${pr.status})`);
    const url = ((await pr.json()) as { html_url?: unknown }).html_url;
    if (typeof url !== "string") throw new Error("GitHub's pull request answer had no address");
    return url;
  }

  async function merge(prUrl: string, patch: JobPatch): Promise<MergeResult<JobWriterRefusal>> {
    const refused = (reason: JobWriterRefusal, detail: string): MergeResult<JobWriterRefusal> => ({ status: "refused", reason, detail });
    const m = PR_URL.exec(prUrl);
    if (!m || !same(m[1]!, patch.repository)) return refused(JOB_WRITER_REFUSALS.notTheGatePr, `${prUrl} is not a pull request in ${patch.repository}`);
    let c: RepositoryClient;
    let branch: string, main: string, held: Awaited<ReturnType<typeof check>>["held"];
    try {
      ({ c, branch, main, held } = await check(patch));
    } catch (e) {
      if (e instanceof Refusal) return refused(e.reason, e.message);
      throw e;
    }

    const bot = await botLogin();
    const pr = await readPullMetadata(c, m[2]!);
    const not = (detail: string) => refused(JOB_WRITER_REFUSALS.notTheGatePr, detail);
    if (pr.state !== "open") return not("the pull request is not open");
    if (pr.user.login !== bot) return not(`opened by ${pr.user.login}, not ${bot}`);
    if (pr.base.ref !== "main") return not(`it targets ${pr.base.ref}, not main`);
    if (pr.head.ref !== branch) return not(`its branch is ${pr.head.ref}, not ${branch}`);
    if (!pr.head.repo || !same(pr.head.repo.full_name, patch.repository)) return not("its branch is not in the product repository");
    const head = pr.head.sha;

    const files = [...(held?.files ?? []), ...patch.files];
    const mine = known.get(prUrl);
    if (mine !== undefined && mine.head !== head) return not(`its head is ${head}, not ${mine.head}, which the gate left there`);
    if (mine === undefined) {
    const listed = await readPullFiles(c, m[2]!);
    const odd = listed.find((f) => f.status !== "added" && f.status !== "modified");
    if (odd) return not(`it ${odd.status} ${odd.filename}; a job patch only adds or changes files`);
    const names = listed.map((f) => f.filename).sort();
    // GitHub lists only the files a pull request changes, so a patch file sent exactly as main has it is not
    // expected there. The check below still reads every patch file at the head commit.
    const changed: string[] = [];
    for (const f of files) if ((await c.read(f.path, patch.baseSha))?.text !== f.content) changed.push(f.path);
    const expected = changed.sort();
    if (JSON.stringify(names) !== JSON.stringify(expected)) return not(`it changes ${names.join(", ")}, not exactly ${expected.join(", ")}`);
    for (const f of files) {
      const at = await c.read(f.path, head);
      if (at?.text !== f.content) return not(`${f.path} at ${head} is not the patch's`);
    }
    if (o.whole !== undefined) known.set(prUrl, { head, updated: false });
    }
    // J-219: accepted tests stay where they are until their code is merged with them.
    if (patch.stage === "tests" && o.whole !== undefined) {
      if (o.readTypecheck !== undefined) {
        const checks = await readCheckRuns((path) => c.call(path), head);
        if (!checks.ok) return { status: "pending", detail: checks.detail };
        const run = checks.runs.find((r) => r.name === "typecheck");
        if (run?.status !== "completed") return { status: "pending", detail: "waiting for the type check of the tests" };
        // A report that cannot be read blocks nothing: the gate refuses only on evidence.
        const report = PASSED.has(run.conclusion ?? "") || !run.html_url ? undefined : await o.readTypecheck(run.html_url);
        const errors = report?.ok === true ? ownErrors(report.text, patch.files) : [];
        if (errors.length > 0) return refused(JOB_WRITER_REFUSALS.checkFailed, `the tests fail the type check, and no code may change them: ${errors.join("; ")}`.slice(0, 900));
      }
      return { status: "merged", sha: head };
    }

    if (patch.stage === "implementation") {
      const checks = await readCheckRuns((path) => c.call(path), head);
      if (!checks.ok) return { status: "pending", detail: checks.detail };
      const runs = checks.runs;
      const failed = runs.find((r) => r.status === "completed" && !PASSED.has(r.conclusion ?? ""));
      if (!failed) {
        const running = runs.filter((r) => r.status !== "completed");
        if (running.length > 0) return { status: "pending", detail: `waiting for ${running.map((r) => r.name).join(", ")}` };
        // Every check the proof query needs (ADR-0027, J-108): `test`, and `typecheck`.
        for (const name of [REQUIRED_CHECK, ...Object.keys(PRODUCT_CHECK_TYPES).filter((n) => n !== REQUIRED_CHECK)]) {
          if (!runs.some((r) => r.name === name && r.conclusion === "success")) return { status: "pending", detail: `waiting for a passing check named ${name}` };
        }
      }
      // J-122 (ADR-0039): the job's tests must have failed where they were added, before its code. Asked also when a
      // check failed (J-132), so a failing code pull request cannot hide tests that passed early (tictactoe J-33).
      if (o.earlyPass) {
        const ep = await o.earlyPass(patch.job, (path) => c.call(path));
        if (ep.status === "pending") return { status: "pending", detail: ep.detail };
        if (ep.status === "detected") {
          return refused(JOB_WRITER_REFUSALS.testsPassBeforeCode, `${patch.job}'s tests passed at ${ep.commit.slice(0, 7)}, before its code (${ep.files.join(", ")}); the owner decides (ADR-0039)`);
        }
      }
      // It passed on the main it was built on, and fails with what has merged since: not the agent's fault.
      if (failed && mine?.updated) return refused(JOB_WRITER_REFUSALS.clash, `check ${failed.name} ended ${failed.conclusion} once ${patch.repository}'s main was taken in`);
      if (failed) return refused(JOB_WRITER_REFUSALS.checkFailed, `check ${failed.name} ended ${failed.conclusion}`);
    }

    if (o.mergesLater) return refused(JOB_WRITER_REFUSALS.mergesLater, `every check passed at ${head}`);
    if (o.whole !== undefined) return mergeWhole(c, { prUrl, number: m[2]!, branch, head, main, repository: patch.repository, whole: o.whole });
    const merged = await mergePull(c, m[2]!, head);
    if (!merged.ok) return refused(JOB_WRITER_REFUSALS.mergeRefused, `GitHub refused the merge (${merged.status})`);
    return { status: "merged", sha: ((await merged.json()) as { sha: string }).sha };
  }

  /** J-251: has the checks run again on the same files, by a commit that changes none. The gate's app may not start a workflow. */
  async function again(patch: JobPatch): Promise<void> {
    const { c, branch } = await check(patch);
    const ref = `/git/refs/heads/${branch}`, tip = await c.call(ref.replace("/refs/", "/ref/"));
    if (!tip.ok) throw new Error(`GitHub refused reading ${branch} (${tip.status})`);
    const head = ((await tip.json()) as { object: { sha: string } }).object.sha, at = await c.call(`/git/commits/${head}`);
    if (!at.ok) throw new Error(`GitHub refused reading ${head} (${at.status})`);
    const made = await c.call("/git/commits", { method: "POST", body: { message: "Run the checks again: what failed fails at random on main", tree: ((await at.json()) as { tree: { sha: string } }).tree.sha, parents: [head] } });
    if (!made.ok) throw new Error(`GitHub refused a commit on ${branch} (${made.status})`);
    const moved = await c.call(ref, { method: "PATCH", body: { sha: ((await made.json()) as { sha: string }).sha, force: false } });
    if (!moved.ok) throw new Error(`GitHub refused moving ${branch} (${moved.status})`);
  }

  /** J-219: merges a head that passed, if it holds main. If main has moved, takes main in, to be tested again. */
  async function mergeWhole(c: RepositoryClient, p: { prUrl: string; number: string; branch: string; head: string; main: string; repository: string; whole: NonNullable<typeof o.whole> }): Promise<MergeResult<JobWriterRefusal>> {
    const refused = (reason: JobWriterRefusal, detail: string): MergeResult<JobWriterRefusal> => ({ status: "refused", reason, detail });
    const holds = async (main: string) => {
      const res = await c.call(`/compare/${main}...${p.head}`);
      if (!res.ok) throw new Error(`GitHub refused comparing main with ${p.branch} (${res.status})`);
      return ((await res.json()) as { status: string }).status === "ahead";
    };
    if (!(await holds(p.main))) {
      const res = await c.call("/merges", { method: "POST", body: { base: p.branch, head: p.main, commit_message: `Take in main at ${p.main}` } });
      if (res.status === 409) return refused(JOB_WRITER_REFUSALS.clash, `it changes what ${p.repository}'s main at ${p.main} has changed too`);
      if (res.status !== 201) throw new Error(`GitHub refused taking main into ${p.branch} (${res.status})`);
      known.set(p.prUrl, { head: ((await res.json()) as { sha: string }).sha, updated: true });
      const said = await p.whole.updated(p.prUrl);
      if (said) return { status: "pending", detail: said.detail };
      return { status: "pending", detail: `main moved to ${p.main}, and was taken in; waiting for the checks on both` };
    }
    // GitHub merges a head whatever main is by then, so only the gate that holds this lock merges, and it looks again first.
    const free = await mergeLock(c, p.main, o.now, p.whole.wait);
    if (free === undefined) return { status: "pending", detail: "another job is being merged" };
    try {
      const now = await c.call("/git/ref/heads/main");
      if (!now.ok) throw new Error(`GitHub refused reading main (${now.status})`);
      if (((await now.json()) as { object: { sha: string } }).object.sha !== p.main) return { status: "pending", detail: "main moved; asking again" };
      const merged = await mergePull(c, p.number, p.head);
      if (!merged.ok) return refused(JOB_WRITER_REFUSALS.mergeRefused, `GitHub refused the merge (${merged.status})`);
      return { status: "merged", sha: ((await merged.json()) as { sha: string }).sha };
    } finally {
      await free();
    }
  }

  return { granted, apply, merge, again };
}
