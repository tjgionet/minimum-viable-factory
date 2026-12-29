// J-103: the product owner's revision run for one outcome whose jobs the reviewer has challenged (PRD-001; ADR-0022,
// ADR-0023, ADR-0012 rule 6). Reads the outcome from this repository's outcomes/, finds its PRD through the product's
// graph.md on main, reads the product's records (src/store/github-records.ts) with no credential, and asks the model
// only if a job of that PRD has an open criteria challenge and is not proven. Makes that one model call through a
// meter that enforces the run's caps, and returns the checked revision (src/product-owner/revise.ts). The patch
// crosses to the gate's job as one base64 line, and the gate reads it back strictly and checks it again.
// Nothing here writes anywhere. Tests: tests/J-103/revise-run.test.ts.
// ADR-0025: it does not revise a job src/reviewer/rounds.ts holds: tested (tests on the product's main), with
// evidence, or waiting for the owner. A job's last revision settles its challenges (J-236, src/product-owner/settle.ts). If every challenged job is held, it makes no model
// call and refuses with waiting_for_owner (or no_open_challenge if none is waiting). It returns the challenges waiting
// for the owner either way. Tests: tests/J-103/rounds-run.test.ts.
import type { PlanningContext } from "../planning/locked-tests.ts";
import { CapReached, type Model, type RunCaps } from "../run/run.ts";
import type { RunUsage } from "../store/graph-store.ts";
import type { ReadState } from "../store/records.ts";
import { parseProductJobs, jobFilePaths, prdFiles, productStore, PRODUCT_CHECKS } from "../build-job/product-jobs.ts";
import { provenJobIds } from "../proof/proven.ts";
import { prdPathFor } from "../reviewer/review-run.ts";
import { prdJobs } from "../reviewer/reviewer.ts";
import { parseOutcome } from "../outcomes/parse.ts";
import { meteredCall } from "./propose-run.ts";
import { liveCriteria, outcomeRepository } from "./product-owner.ts";
import { openCriteriaChallenges, reviseJobs, type ReviseRefusal, type RevisionPatch } from "./revise.ts";
import type { Settled } from "./settle.ts";
import { HOLDS, reviewHolds, sendBackReasons, type Hold, type WaitingChallenge } from "../reviewer/rounds.ts";

export const REVISE_RUN_REFUSALS = {
  badOutcomePath: "bad_outcome_path",
  notAnOutcome: "not_an_outcome",
  noRepository: "no_repository",
  factoryRepository: "factory_repository",
  notProposed: "not_proposed",
  badProductGraph: "bad_product_graph",
  noOpenChallenge: "no_open_challenge",
  waitingForOwner: "waiting_for_owner",
  capReached: "cap_reached",
} as const;
type RunRefusal = (typeof REVISE_RUN_REFUSALS)[keyof typeof REVISE_RUN_REFUSALS];

const OUTCOME_FILE = /^outcomes\/[a-z0-9][a-z0-9-]{0,99}\.md$/;
const PRD_PATH = /^prd\/[A-Za-z0-9][A-Za-z0-9._-]*\.md$/;

export async function reviseForOutcome(o: {
  outcomeFile: string;
  readOutcome(file: string): string;
  factoryRepository: string;
  /** Reads a file from the product repository's main; undefined if it is absent. */
  readFile(repository: string, path: string): Promise<string | undefined>;
  /** Reads the product's records, from its records branch, with no credential. */
  readRecords(repository: string): Promise<ReadState>;
  /** Whether a job has tests on the product's main (ADR-0025). */
  hasTests?(repository: string, job: string): Promise<boolean>;
  /** The product's locked tests for the planning agent (J-123, ADR-0040); without it, one call as before. */
  planning?(repository: string): Promise<PlanningContext>;
  model: Model;
  caps: RunCaps;
  now: () => Date;
}): Promise<
  | { ok: true; /** No jobs: nothing changes, and only the settlement is handed on (J-236). */ patch: RevisionPatch; settled: Settled[]; skipped: { job: string; reason: Hold }[]; waiting: WaitingChallenge[]; usage: RunUsage }
  | { ok: false; reason: ReviseRefusal | RunRefusal; detail: string; skipped: { job: string; reason: Hold }[]; waiting: WaitingChallenge[]; usage: RunUsage }
> {
  const meter = meteredCall(o.model, o.caps, o.now);
  let skipped: { job: string; reason: Hold }[] = [];
  let waiting: WaitingChallenge[] = [];
  const refused = (reason: ReviseRefusal | RunRefusal, detail: string) => ({ ok: false as const, reason, detail, skipped, waiting, usage: { ...meter.usage } });
  if (!OUTCOME_FILE.test(o.outcomeFile)) return refused(REVISE_RUN_REFUSALS.badOutcomePath, `${o.outcomeFile} is not an outcome file in outcomes/`);
  const text = o.readOutcome(o.outcomeFile);
  try {
    parseOutcome(o.outcomeFile, "", text);
  } catch (e) {
    return refused(REVISE_RUN_REFUSALS.notAnOutcome, (e as Error).message);
  }
  const repository = outcomeRepository(text);
  if (repository === undefined) return refused(REVISE_RUN_REFUSALS.noRepository, `${o.outcomeFile} has no "Repository: owner/name" line`);
  if (repository.toLowerCase() === o.factoryRepository.toLowerCase()) {
    return refused(REVISE_RUN_REFUSALS.factoryRepository, `${o.outcomeFile} names this factory repository; a product has its own (ADR-0022)`);
  }

  const graph = await o.readFile(repository, "graph.md");
  if (graph === undefined) return refused(REVISE_RUN_REFUSALS.notProposed, `${repository} has no graph.md`);
  const prd = prdPathFor(graph, o.outcomeFile);
  if (prd === undefined || !PRD_PATH.test(prd)) return refused(REVISE_RUN_REFUSALS.notProposed, `${repository}'s graph.md has no PRD in prd/ for ${o.outcomeFile}`);

  let proven: string[];
  let challenges;
  let last: string[] = [];
  let ownerReasons: { job: string; reason: string }[] = [];
  let prdText: string | undefined;
  const prds = new Map<string, string | undefined>();
  try {
    for (const path of prdFiles(graph)) prds.set(path, await o.readFile(repository, path));
    for (const path of jobFilePaths(graph, prds.values())) prds.set(path, await o.readFile(repository, path));
    prdText = prds.get(prd);
    if (prdText === undefined) return refused(REVISE_RUN_REFUSALS.notProposed, `${repository} has no ${prd}`);
    const store = await productStore(parseProductJobs(graph, (p) => prds.get(p)), await o.readRecords(repository));
    proven = await provenJobIds(store, PRODUCT_CHECKS, o.now());
    const ids = prdJobs(prdText).map((j) => j.id);
    const tested = new Set<string>();
    if (o.hasTests) for (const id of ids) if (await o.hasTests(repository, id)) tested.add(id);
    const holds = await reviewHolds(store, ids, tested);
    waiting = holds.waiting;
    const open = (await openCriteriaChallenges(store, ids)).filter((c) => !proven.includes(c.job));
    skipped = [...new Set(open.map((c) => c.job))].filter((j) => holds.held.has(j) && holds.held.get(j) !== HOLDS.lastRevision).map((job) => ({ job, reason: holds.held.get(job)! }));
    last = ids.filter((j) => holds.held.get(j) === HOLDS.lastRevision);
    challenges = open.filter((c) => !holds.held.has(c.job) || last.includes(c.job));
    ownerReasons = [...(await sendBackReasons(store, ids))].map(([job, reason]) => ({ job, reason }));
  } catch (e) {
    return refused(REVISE_RUN_REFUSALS.badProductGraph, (e as Error).message);
  }
  if (challenges.length === 0 && skipped.some((s) => s.reason === HOLDS.waitingForOwner)) {
    return refused(REVISE_RUN_REFUSALS.waitingForOwner, `every challenged job in ${repository}'s ${prd} is held; ${waiting.length} challenge(s) wait for the owner to dismiss them or send their job back`);
  }
  if (challenges.length === 0) {
    return refused(REVISE_RUN_REFUSALS.noOpenChallenge, `no unproven job in ${repository}'s ${prd} has an open criteria challenge; nothing to revise`);
  }

  try {
    const r = await reviseJobs({
      intentId: `revise:${o.outcomeFile}`, outcome: { file: o.outcomeFile, text }, repository,
      prd: { path: prd, text: prdText }, challenges, last, proven, ownerReasons, call: meter.call,
      live: await liveCriteria(graph, async (path) => prds.get(path)),
      ...(o.planning ? { planning: await o.planning(repository) } : {}),
    });
    if (!r.ok) return refused(r.reason, r.detail);
    return { ok: true, patch: r.patch, settled: r.settled, skipped, waiting, usage: { ...meter.usage } };
  } catch (e) {
    if (e instanceof CapReached) return refused(REVISE_RUN_REFUSALS.capReached, e.why);
    throw e;
  }
}
