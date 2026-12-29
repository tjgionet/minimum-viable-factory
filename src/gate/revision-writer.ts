// J-103: the gate applies the product owner's revision of challenged jobs' criteria to the product repository, through
// the gate GitHub App (PRD-001; ADR-0022 points 3, 5 and 6, ADR-0023 point 5, ADR-0004, H3). It trusts nothing the
// revise job hands it: before it writes, and again before it merges, it reads the product's main and records itself
// and checks the patch against them:
//   - the app is installed only on chosen product repositories, never on all and never on this factory repository,
//     and the product is one of them; every write uses a token limited to the one product repository;
//   - the patch's PRD is the one the product's graph.md links for the patch's outcome, and main's PRD is still the
//     exact text the revision was built on (otherwise prd_moved: revise again);
//   - src/product-owner/revise.ts checkRevision passes, with the open criteria challenges and the proof the gate
//     reads from the product's records: only challenged, unproven jobs' criteria change, and nothing else;
//   - the jobs the patch says it revises are exactly the jobs whose criteria it changes;
//   - ADR-0025: a job src/reviewer/rounds.ts holds, but for its last revision, is not counted as challenged,
//     so revising it is refused (not_challenged).
// The revision is one pull request on its own revise/ branch, changing exactly the one PRD file. The gate merges only
// that pull request, opened by its own app, still exactly the patch, at the head commit it checked, once every check
// on it has passed and one of them is the product's `test` check. Like every gate writer it never reads a pull
// request's title or body: the pull request reads are src/gate/product-writer.ts's (tests/J-101/outcomes.test.ts).
// Tests: tests/J-103/revision-writer.test.ts.
import {
  gateAppClient, mergePull, readCheckRuns, readPullFiles, readPullMetadata, type GateAppOptions, type MergeResult, type RepositoryClient,
} from "./product-writer.ts";
import { REQUIRED_CHECK } from "./job-writer.ts";
import { parseProductJobs, jobFilePaths, prdFiles, productStore, PRODUCT_CHECKS } from "../build-job/product-jobs.ts";
import { readRecords } from "../store/github-records.ts";
import { provenJobIds } from "../proof/proven.ts";
import { prdPathFor } from "../reviewer/review-run.ts";
import { prdJobs } from "../reviewer/reviewer.ts";
import { checkRevision, openCriteriaChallenges, sha256Hex, type RevisionPatch } from "../product-owner/revise.ts";
import { HOLDS, reviewHolds } from "../reviewer/rounds.ts";
import { doneWhenOf } from "../planning/prd.ts";
import { testedJobs } from "./product-records.ts";

/** The reason codes (ADR-0015), besides src/product-owner/revise.ts REVISE_REFUSALS, which checkRevision gives. */
export const REVISION_WRITER_REFUSALS = {
  installedOnFactory: "installed_on_factory",
  allRepositories: "installed_on_all_repositories",
  factoryRepository: "factory_repository",
  notGranted: "repository_not_granted",
  badProductGraph: "bad_product_graph",
  wrongPrd: "wrong_prd",
  prdMoved: "prd_moved",
  badPatch: "bad_patch",
  notTheGatePr: "not_the_gate_pr",
  checkFailed: "check_failed",
  mergeRefused: "merge_refused",
} as const;

const PRD_FILE = /^prd\/(PRD-[0-9]{3,6})-[A-Za-z0-9._-]*\.md$/;
const PR_URL = /^https:\/\/github\.com\/([A-Za-z0-9-]+\/[A-Za-z0-9._-]+)\/pull\/([0-9]{1,9})$/;
const PASSED = new Set(["success", "neutral", "skipped"]);
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** The pull request's branch: revise/, the PRD's ID, and the first 12 hex digits of the new text's SHA-256. */
export function revisionBranch(patch: RevisionPatch): string {
  const id = PRD_FILE.exec(patch.prd)?.[1];
  if (id === undefined) throw new Error(`${REVISION_WRITER_REFUSALS.badPatch}: ${patch.prd} is not a PRD file`);
  return `revise/${id.toLowerCase()}-${sha256Hex(patch.content).slice(0, 12)}`;
}

class Refusal extends Error {
  readonly reason: string;
  constructor(reason: string, detail: string) {
    super(`${reason}: ${detail}`);
    this.reason = reason;
  }
}

/** outcome: an approved outcome on this factory's main, so a revision can bring the PRD's copy of its Done when list up to it (J-234). */
export function revisionWriter(o: GateAppOptions & { outcome?: (file: string) => string | undefined }) {
  const { granted, repositoryClient, botLogin } = gateAppClient(o);

  /** Everything the gate checks against the product's main and records, before it writes and again before it merges. */
  async function check(patch: RevisionPatch): Promise<{ c: RepositoryClient; branch: string; mainSha: string; blob: string }> {
    if (same(patch.repository, o.factoryRepository)) {
      throw new Refusal(REVISION_WRITER_REFUSALS.factoryRepository, "a revision never changes this factory repository (ADR-0022)");
    }
    const g = await granted();
    if (!g.ok) throw new Refusal(g.reason, g.detail);
    if (!g.repositories.some((r) => same(r, patch.repository))) {
      throw new Refusal(REVISION_WRITER_REFUSALS.notGranted, `the gate GitHub App is not installed on ${patch.repository}`);
    }
    let branch: string;
    try {
      branch = revisionBranch(patch);
    } catch (e) {
      throw new Refusal(REVISION_WRITER_REFUSALS.badPatch, (e as Error).message);
    }
    const c = await repositoryClient(patch.repository);

    const main = await c.call("/git/ref/heads/main");
    if (!main.ok) throw new Error(`GitHub refused reading main (${main.status})`);
    const mainSha = ((await main.json()) as { object: { sha: string } }).object.sha;
    const graph = await c.read("graph.md", mainSha);
    if (graph === undefined) throw new Refusal(REVISION_WRITER_REFUSALS.badProductGraph, `${patch.repository} has no graph.md`);
    if (prdPathFor(graph.text, patch.outcome) !== patch.prd) {
      throw new Refusal(REVISION_WRITER_REFUSALS.wrongPrd, `${patch.repository}'s graph.md does not link ${patch.prd} for ${patch.outcome}`);
    }
    const prds = new Map<string, { sha: string; text: string } | undefined>();
    let jobs;
    try {
      for (const path of prdFiles(graph.text)) prds.set(path, await c.read(path, mainSha));
      for (const path of jobFilePaths(graph.text, [...prds.values()].map((x) => x?.text))) prds.set(path, await c.read(path, mainSha));
      jobs = parseProductJobs(graph.text, (p) => prds.get(p)?.text);
    } catch (e) {
      throw new Refusal(REVISION_WRITER_REFUSALS.badProductGraph, (e as Error).message);
    }
    const prd = prds.get(patch.prd)!;
    if (sha256Hex(prd.text) !== patch.basePrdSha256) {
      throw new Refusal(REVISION_WRITER_REFUSALS.prdMoved, `${patch.prd} on ${patch.repository}'s main is not the text the revision was built on; revise again`);
    }

    const records = await readRecords(c.call);
    let proven: string[];
    let challenged: string[];
    try {
      const store = await productStore(jobs, (f) => records.texts.get(f));
      proven = await provenJobIds(store, PRODUCT_CHECKS, o.now());
      const ids = prdJobs(prd.text).map((j) => j.id);
      const { held } = await reviewHolds(store, ids, await testedJobs(c, mainSha, ids));
      challenged = [...new Set((await openCriteriaChallenges(store, ids)).map((c) => c.job))].filter((j) => !held.has(j) || held.get(j) === HOLDS.lastRevision);
    } catch (e) {
      throw new Refusal(REVISION_WRITER_REFUSALS.badProductGraph, `the product's records: ${(e as Error).message}`);
    }
    const checked = checkRevision(prd.text, patch.content, { challenged, proven, doneWhen: doneWhenOf(o.outcome?.(patch.outcome) ?? "") });
    if (!checked.ok) throw new Refusal(checked.reason, checked.detail);
    if (JSON.stringify(checked.revised) !== JSON.stringify(patch.jobs)) {
      throw new Refusal(REVISION_WRITER_REFUSALS.badPatch, `the patch says it revises ${patch.jobs.join(", ")}, but it changes ${checked.revised.join(", ")}`);
    }
    return { c, branch, mainSha, blob: prd.sha };
  }

  async function apply(patch: RevisionPatch): Promise<string> {
    const { c, branch, mainSha, blob } = await check(patch);
    const id = PRD_FILE.exec(patch.prd)![1]!;
    const made = await c.call("/git/refs", { method: "POST", body: { ref: `refs/heads/${branch}`, sha: mainSha } });
    if (!made.ok) throw new Error(`GitHub refused creating ${branch} (${made.status}); a branch left by an earlier attempt is never reused`);
    const title = `${id}: revised criteria for ${patch.jobs.join(", ")}`;
    const res = await c.call(c.contentsPath(patch.prd), {
      method: "PUT", body: { message: `${title}: ${patch.prd}`, content: Buffer.from(patch.content, "utf8").toString("base64"), branch, sha: blob },
    });
    if (!res.ok) throw new Error(`GitHub refused writing ${patch.prd} (${res.status})`);
    const pr = await c.call("/pulls", { method: "POST", body: {
      title, head: branch, base: "main",
      body: `The product owner's revision of the criteria of ${patch.jobs.join(", ")}, which the reviewer challenged, for the outcome \`${patch.outcome}\` in ${o.factoryRepository}. Checked by code (J-103): only challenged, unproven jobs' criteria change, and nothing else. The gate merges this once every check passes; the reviewer then reads the new criteria.`,
    } });
    if (!pr.ok) throw new Error(`GitHub refused opening the pull request (${pr.status})`);
    const url = ((await pr.json()) as { html_url?: unknown }).html_url;
    if (typeof url !== "string") throw new Error("GitHub's pull request answer had no address");
    return url;
  }

  async function merge(prUrl: string, patch: RevisionPatch): Promise<MergeResult<string>> {
    const refused = (reason: string, detail: string): MergeResult<string> => ({ status: "refused", reason, detail });
    const m = PR_URL.exec(prUrl);
    if (!m || !same(m[1]!, patch.repository)) return refused(REVISION_WRITER_REFUSALS.notTheGatePr, `${prUrl} is not a pull request in ${patch.repository}`);
    let c: RepositoryClient;
    let branch: string;
    try {
      ({ c, branch } = await check(patch));
    } catch (e) {
      if (e instanceof Refusal) return refused(e.reason, e.message);
      throw e;
    }

    const bot = await botLogin();
    const pr = await readPullMetadata(c, m[2]!);
    const not = (detail: string) => refused(REVISION_WRITER_REFUSALS.notTheGatePr, detail);
    if (pr.state !== "open") return not("the pull request is not open");
    if (pr.user.login !== bot) return not(`opened by ${pr.user.login}, not ${bot}`);
    if (pr.base.ref !== "main") return not(`it targets ${pr.base.ref}, not main`);
    if (pr.head.ref !== branch) return not(`its branch is ${pr.head.ref}, not ${branch}`);
    if (!pr.head.repo || !same(pr.head.repo.full_name, patch.repository)) return not("its branch is not in the product repository");
    const head = pr.head.sha;

    const listed = await readPullFiles(c, m[2]!);
    if (listed.length !== 1 || listed[0]!.filename !== patch.prd || listed[0]!.status !== "modified") {
      return not(`it changes ${listed.map((f) => `${f.filename} (${f.status})`).join(", ") || "nothing"}, not exactly ${patch.prd} (modified)`);
    }
    const at = await c.read(patch.prd, head);
    if (at?.text !== patch.content) return not(`${patch.prd} at ${head} is not the revision's`);

    const checks = await readCheckRuns((path) => c.call(path), head);
    if (!checks.ok) return { status: "pending", detail: checks.detail };
    const runs = checks.runs;
    const failed = runs.find((r) => r.status === "completed" && !PASSED.has(r.conclusion ?? ""));
    if (failed) return refused(REVISION_WRITER_REFUSALS.checkFailed, `check ${failed.name} ended ${failed.conclusion}`);
    const running = runs.filter((r) => r.status !== "completed");
    if (running.length > 0) return { status: "pending", detail: `waiting for ${running.map((r) => r.name).join(", ")}` };
    if (!runs.some((r) => r.name === REQUIRED_CHECK && r.conclusion === "success")) {
      return { status: "pending", detail: `waiting for a passing check named ${REQUIRED_CHECK}` };
    }

    const merged = await mergePull(c, m[2]!, head);
    if (!merged.ok) return refused(REVISION_WRITER_REFUSALS.mergeRefused, `GitHub refused the merge (${merged.status})`);
    return { status: "merged", sha: ((await merged.json()) as { sha: string }).sha };
  }

  return { granted, apply, merge };
}
