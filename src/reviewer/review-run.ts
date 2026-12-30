// J-103: the reviewer's run for one outcome whose jobs are in its product's graph (PRD-001; ADR-0022, ADR-0007,
// ADR-0012 rule 6). Reads the outcome from this repository's outcomes/, finds its PRD through the product's graph.md,
// reads the jobs and criteria from that PRD on the product's main, and makes the reviewer's one model call through
// the run's caps. Writes nothing anywhere: it returns the checked challenges, for src/reviewer/challenges.ts to
// record in the product's records. Tests: tests/J-103/review-run.test.ts.
// ADR-0025: with the product's records and its tests on main, it reads only the jobs src/reviewer/rounds.ts does not
// hold (tested, has evidence, rounds used, waiting for the owner), and makes no model call if none is left. It
// returns the jobs it skipped and why, and the challenges waiting for the owner. Tests: tests/J-103/rounds-run.test.ts.
import type { PlanningContext } from "../planning/locked-tests.ts";
import type { Constraint } from "../planning/constraints.ts";
import type { CriterionNode } from "../planning/criteria.ts";
import { liveCriteria } from "../product-owner/product-owner.ts";
import { deliveredJobIds } from "../store/deliveries.ts";
import { waitToBeTaken } from "../store/first-versions.ts";
import { CapReached, type Model, type RunCaps } from "../run/run.ts";
import type { RunUsage } from "../store/graph-store.ts";
import { meteredCall } from "../product-owner/propose-run.ts";
import { outcomeRepository } from "../product-owner/product-owner.ts";
import { prdJobs, resolvePursued, reviewCriteria, type Challenge, type ReviewRefusal, type ReviewedJob } from "./reviewer.ts";
import type { ReadState } from "../store/records.ts";
import { parseProductJobs, jobFilePaths, prdFiles, productStore } from "../build-job/product-jobs.ts";
import { reviewHolds, type Hold, type WaitingChallenge } from "./rounds.ts";

export const REVIEW_RUN_REFUSALS = {
  badOutcomePath: "bad_outcome_path",
  noRepository: "no_repository",
  factoryRepository: "factory_repository",
  notProposed: "not_proposed",
  badProductGraph: "bad_product_graph",
  nothingToReview: "nothing_to_review",
  capReached: "cap_reached",
} as const;
type RunRefusal = (typeof REVIEW_RUN_REFUSALS)[keyof typeof REVIEW_RUN_REFUSALS];

const OUTCOME_FILE = /^outcomes\/[a-z0-9][a-z0-9-]{0,99}\.md$/;
const PRD_PATH = /^prd\/[A-Za-z0-9][A-Za-z0-9._-]*\.md$/;
const FILE_PATH = /^[A-Za-z0-9_.][A-Za-z0-9._\/-]{0,299}$/;
const REPOSITORY = /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/;
type Fetch = (url: string, init?: { headers?: Record<string, string> }) => Promise<Response>;

/** The bearer authorization for a read token, or none: unauthenticated reads share a 60-an-hour limit and fail with 403. */
function authorization(token: string | undefined): Record<string, string> {
  return token ? { authorization: `Bearer ${token}` } : {};
}

/** Reads a file from a product repository's main through GitHub's API, with the read token if given; undefined if it is absent. */
export function githubFileReader(fetch: Fetch, token?: string): (repository: string, path: string) => Promise<string | undefined> {
  return async (repository, path) => {
    if (!REPOSITORY.test(repository)) throw new Error(`not a repository: ${JSON.stringify(repository)}`);
    if (!FILE_PATH.test(path) || path.split("/").some((s) => s === "" || s === "." || s === "..")) throw new Error(`not a file path: ${JSON.stringify(path)}`);
    const res = await fetch(`https://api.github.com/repos/${repository}/contents/${path}?ref=main`, {
      headers: { accept: "application/vnd.github.raw+json", "x-github-api-version": "2022-11-28", "user-agent": "factory-reviewer", ...authorization(token) },
    });
    if (res.status === 404) return undefined;
    if (!res.ok) throw new Error(`GitHub refused reading ${repository}'s ${path} (${res.status})`);
    return res.text();
  };
}

/**
 * Whether a job has tests on a product repository's main: a non-empty tests/<job>/ folder, read through GitHub's API
 * with the read token if given.
 */
export function githubTestsReader(fetch: Fetch, token?: string): (repository: string, job: string) => Promise<boolean> {
  return async (repository, job) => {
    if (!REPOSITORY.test(repository)) throw new Error(`not a repository: ${JSON.stringify(repository)}`);
    if (!/^J-[0-9]{1,6}$/.test(job)) throw new Error(`not a job: ${JSON.stringify(job)}`);
    const res = await fetch(`https://api.github.com/repos/${repository}/contents/tests/${job}?ref=main`, {
      headers: { accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", "user-agent": "factory-reviewer", ...authorization(token) },
    });
    if (res.status === 404) return false;
    if (!res.ok) throw new Error(`GitHub refused reading ${repository}'s tests/${job} (${res.status})`);
    const listing = await res.json();
    return Array.isArray(listing) && listing.length > 0;
  };
}

/** The PRD path on the product graph's Outcomes row for this factory outcome, or undefined. */
export function prdPathFor(graph: string, outcomeFile: string): string | undefined {
  for (const line of graph.split("\n")) {
    if (!line.trim().startsWith("|")) continue;
    const cells = line.split("|").slice(1, -1).map((c) => c.trim());
    if (cells.length < 3 || cells[cells.length - 1] !== outcomeFile) continue;
    const link = /^\[PRD-[0-9]+\]\(([^)]*)\)$/.exec(cells[0]!);
    if (link) return link[1];
  }
  return undefined;
}

/** A job the reviewer did not read, and why (src/reviewer/rounds.ts HOLDS). */
export interface Skipped { job: string; reason: Hold }

export async function reviewForOutcome(o: {
  outcomeFile: string;
  readOutcome(file: string): string;
  factoryRepository: string;
  readFile(repository: string, path: string): Promise<string | undefined>;
  /** Reads the product's records, from its records branch, with no credential (ADR-0025). */
  readRecords?(repository: string): Promise<ReadState>;
  /** Whether a job has tests on the product's main (ADR-0025). */
  hasTests?(repository: string, job: string): Promise<boolean>;
  /** The product's locked tests for the planning agent (J-123, ADR-0040); without it, one call as before. */
  planning?(repository: string): Promise<PlanningContext>;
  /** The constraints every product must keep (J-130, ADR-0044); without them, as before. */
  constraints?: readonly Constraint[];
  /** J-241: the reviewer sees every rule of the product, of jobs built or not, and answers a checklist. */
  everyRule?: boolean;
  model: Model;
  caps: RunCaps;
  now: () => Date;
}): Promise<
  | { ok: true; repository: string; prd: string; jobs: ReviewedJob[]; challenges: Challenge[]; leftOut?: Challenge[]; items?: number; skipped: Skipped[]; waiting: WaitingChallenge[]; usage: RunUsage }
  | { ok: false; reason: ReviewRefusal | RunRefusal; detail: string; skipped: Skipped[]; waiting: WaitingChallenge[]; usage: RunUsage }
> {
  const meter = meteredCall(o.model, o.caps, o.now);
  let skipped: Skipped[] = [];
  let waiting: WaitingChallenge[] = [];
  const refused = (reason: ReviewRefusal | RunRefusal, detail: string) => ({ ok: false as const, reason, detail, skipped, waiting, usage: { ...meter.usage } });
  if (!OUTCOME_FILE.test(o.outcomeFile)) return refused(REVIEW_RUN_REFUSALS.badOutcomePath, `${o.outcomeFile} is not an outcome file in outcomes/`);
  const text = o.readOutcome(o.outcomeFile);
  const repository = outcomeRepository(text);
  if (repository === undefined) return refused(REVIEW_RUN_REFUSALS.noRepository, `${o.outcomeFile} has no "Repository: owner/name" line`);
  if (repository.toLowerCase() === o.factoryRepository.toLowerCase()) {
    return refused(REVIEW_RUN_REFUSALS.factoryRepository, `${o.outcomeFile} names this factory repository; a product has its own (ADR-0022)`);
  }

  const graph = await o.readFile(repository, "graph.md");
  if (graph === undefined) return refused(REVIEW_RUN_REFUSALS.notProposed, `${repository} has no graph.md`);
  const prd = prdPathFor(graph, o.outcomeFile);
  if (prd === undefined || !PRD_PATH.test(prd)) return refused(REVIEW_RUN_REFUSALS.notProposed, `${repository}'s graph.md has no PRD in prd/ for ${o.outcomeFile}`);
  const prdText = await o.readFile(repository, prd);
  if (prdText === undefined) return refused(REVIEW_RUN_REFUSALS.notProposed, `${repository} has no ${prd}`);
  let jobs = prdJobs(prdText);
  let others: ReviewedJob[] = [];
  let rules: (CriterionNode & { built: boolean })[] | undefined;
  // J-140 follow-up: a new-shape job's criteria are those it pursues, from the PRDs' criteria lists.
  if (jobs.some((j) => j.pursues && j.criteria.length === 0)) {
    const texts: (string | undefined)[] = [prdText];
    for (const p of prdFiles(graph)) if (p !== prd) texts.push(await o.readFile(repository, p));
    jobs = resolvePursued(jobs, texts);
  }

  try {
    const tested = new Set<string>();
    if (o.hasTests) for (const j of jobs) if (await o.hasTests(repository, j.id)) tested.add(j.id);
    let store;
    if (o.readRecords) {
      const prds = new Map<string, string | undefined>();
      for (const path of prdFiles(graph)) prds.set(path, path === prd ? prdText : await o.readFile(repository, path));
      for (const path of jobFilePaths(graph, prds.values())) prds.set(path, await o.readFile(repository, path));
      store = await productStore(parseProductJobs(graph, (p) => prds.get(p)), await o.readRecords(repository));
    } else {
      store = await productStore(jobs.map((j) => ({ ...j, requires: [], anchors: [] })));
    }
    const holds = await reviewHolds(store, jobs.map((j) => j.id), tested, await waitToBeTaken(store, tested, async (path) => await o.readFile(repository, path) !== undefined));
    skipped = [...holds.held].map(([job, reason]) => ({ job, reason }));
    waiting = holds.waiting;
    others = jobs.filter((j) => holds.held.has(j.id));
    jobs = jobs.filter((j) => !holds.held.has(j.id));
    if (o.everyRule === true) {
      const under = new Set(jobs.map((j) => j.id)), built = new Set(await deliveredJobIds(store));
      const live = await liveCriteria(graph, (p) => (p === prd ? Promise.resolve(prdText) : o.readFile(repository, p)));
      rules = live.filter((c) => !under.has(c.job)).map((c) => ({ ...c, built: built.has(c.job) || !c.id.startsWith("J-") }));
    }
  } catch (e) {
    return refused(REVIEW_RUN_REFUSALS.badProductGraph, (e as Error).message);
  }
  if (jobs.length === 0 && skipped.length > 0) {
    return refused(REVIEW_RUN_REFUSALS.nothingToReview, `every job in ${repository}'s ${prd} is tested, has evidence or has used its rounds; nothing to review`);
  }

  try {
    const r = await reviewCriteria({
      intentId: `review:${o.outcomeFile}`, outcome: { file: o.outcomeFile, text }, jobs, others, call: meter.call, ...(rules !== undefined ? { rules } : {}),
      ...(o.planning ? { planning: await o.planning(repository) } : {}),
      ...(o.constraints !== undefined ? { constraints: o.constraints } : {}),
    });
    if (!r.ok) return refused(r.reason, r.detail);
    return { ok: true, repository, prd, jobs, challenges: r.challenges, ...(r.leftOut ? { leftOut: r.leftOut } : {}), ...(r.items !== undefined ? { items: r.items } : {}), skipped, waiting, usage: { ...meter.usage } };
  } catch (e) {
    if (e instanceof CapReached) return refused(REVIEW_RUN_REFUSALS.capReached, e.why);
    throw e;
  }
}
