// J-103: the reviewer's run for one outcome whose jobs are in its product's graph (PRD-001; ADR-0022, ADR-0007,
// ADR-0012 rule 6). Reads the outcome from this repository's outcomes/, finds its PRD through the product's graph.md,
// reads the jobs and criteria from that PRD on the product's main, and makes the reviewer's one model call through
// the run's caps. Writes nothing anywhere: it returns the checked challenges, for src/reviewer/challenges.ts to
// record in the product's records. Tests: tests/J-103/review-run.test.ts.
import { CapReached, type Model, type RunCaps } from "../run/run.ts";
import type { RunUsage } from "../store/graph-store.ts";
import { meteredCall } from "../product-owner/propose-run.ts";
import { outcomeRepository } from "../product-owner/product-owner.ts";
import { prdJobs, reviewCriteria, type Challenge, type ReviewRefusal, type ReviewedJob } from "./reviewer.ts";

export const REVIEW_RUN_REFUSALS = {
  badOutcomePath: "bad_outcome_path",
  noRepository: "no_repository",
  factoryRepository: "factory_repository",
  notProposed: "not_proposed",
  capReached: "cap_reached",
} as const;
type RunRefusal = (typeof REVIEW_RUN_REFUSALS)[keyof typeof REVIEW_RUN_REFUSALS];

const OUTCOME_FILE = /^outcomes\/[a-z0-9][a-z0-9-]{0,99}\.md$/;
const PRD_PATH = /^prd\/[A-Za-z0-9][A-Za-z0-9._-]*\.md$/;
const FILE_PATH = /^[A-Za-z0-9_.][A-Za-z0-9._\/-]{0,299}$/;
const REPOSITORY = /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/;
type Fetch = (url: string, init?: { headers?: Record<string, string> }) => Promise<Response>;

/** Reads a file from a product repository's main through GitHub's API; undefined if it is absent. */
export function githubFileReader(fetch: Fetch): (repository: string, path: string) => Promise<string | undefined> {
  return async (repository, path) => {
    if (!REPOSITORY.test(repository)) throw new Error(`not a repository: ${JSON.stringify(repository)}`);
    if (!FILE_PATH.test(path) || path.split("/").some((s) => s === "" || s === "." || s === "..")) throw new Error(`not a file path: ${JSON.stringify(path)}`);
    const res = await fetch(`https://api.github.com/repos/${repository}/contents/${path}?ref=main`, {
      headers: { accept: "application/vnd.github.raw+json", "x-github-api-version": "2022-11-28", "user-agent": "factory-reviewer" },
    });
    if (res.status === 404) return undefined;
    if (!res.ok) throw new Error(`GitHub refused reading ${repository}'s ${path} (${res.status})`);
    return res.text();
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

export async function reviewForOutcome(o: {
  outcomeFile: string;
  readOutcome(file: string): string;
  factoryRepository: string;
  readFile(repository: string, path: string): Promise<string | undefined>;
  model: Model;
  caps: RunCaps;
  now: () => Date;
}): Promise<
  | { ok: true; repository: string; prd: string; jobs: ReviewedJob[]; challenges: Challenge[]; usage: RunUsage }
  | { ok: false; reason: ReviewRefusal | RunRefusal; detail: string; usage: RunUsage }
> {
  const meter = meteredCall(o.model, o.caps, o.now);
  const refused = (reason: ReviewRefusal | RunRefusal, detail: string) => ({ ok: false as const, reason, detail, usage: { ...meter.usage } });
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
  const jobs = prdJobs(prdText);

  try {
    const r = await reviewCriteria({ intentId: `review:${o.outcomeFile}`, outcome: { file: o.outcomeFile, text }, jobs, call: meter.call });
    if (!r.ok) return refused(r.reason, r.detail);
    return { ok: true, repository, prd, jobs, challenges: r.challenges, usage: { ...meter.usage } };
  } catch (e) {
    if (e instanceof CapReached) return refused(REVIEW_RUN_REFUSALS.capReached, `the run's ${e.cap} cap was reached`);
    throw e;
  }
}
