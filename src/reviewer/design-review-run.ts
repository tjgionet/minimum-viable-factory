// J-109 (ADR-0026): the design reviewer's run for one outcome. It reads the outcome from this repository's outcomes/,
// the product's graph and PRD from its main, and its records; it reviews each proven job that no design review has
// read with its latest run (src/store/design-findings.ts designReviewTargets) and that has browser tests (a UI job;
// one proven only by unit tests is skipped and its run never read). J-121 (ADR-0038): each run's archive is read
// once, before any model call, so a refused read costs nothing; each job gets an index of its distinct screenshots
// from the archive's central directory, and the reviewer views the ones it chooses, unpacked only then. A review is a
// few metered calls (turns), under the run's caps. It returns the reviews as data for the gate and writes
// nothing. Tests: tests/J-109/design-run.test.ts.
import { CapReached, type Model, type RunCaps } from "../run/run.ts";
import type { RunUsage } from "../store/graph-store.ts";
import type { ReadState } from "../store/records.ts";
import { meteredCall } from "../product-owner/propose-run.ts";
import { outcomeRepository } from "../product-owner/product-owner.ts";
import { parseOutcome } from "../outcomes/parse.ts";
import { parseProductJobs, jobFilePaths, prdFiles, productStore, PRODUCT_CHECKS } from "../build-job/product-jobs.ts";
import { prdPathFor } from "./review-run.ts";
import { prdJobs, resolvePursued } from "./reviewer.ts";
import { designDismissals, designReviewTargets } from "../store/design-findings.ts";
import { MAX_MUST_KNOW, reviewDesignByRetrieval, type DesignReviewRefusal } from "./design-review.ts";
import { ArchiveError, screenshotIndex, unzipFiles, type IndexedScreenshot, type ScreenshotRefusal } from "./screenshots.ts";
import type { DesignReviewPatch } from "./design-patch.ts";

export const DESIGN_RUN_REFUSALS = {
  badOutcomePath: "bad_outcome_path",
  noRepository: "no_repository",
  factoryRepository: "factory_repository",
  notProposed: "not_proposed",
  badProductGraph: "bad_product_graph",
  nothingToReview: "nothing_to_review",
  screenshotsRefused: "screenshots_refused",
  capReached: "cap_reached",
} as const;
type RunRefusal = (typeof DESIGN_RUN_REFUSALS)[keyof typeof DESIGN_RUN_REFUSALS];

const OUTCOME_FILE = /^outcomes\/[a-z0-9][a-z0-9-]{0,99}\.md$/;
const PRD_PATH = /^prd\/[A-Za-z0-9][A-Za-z0-9._-]*\.md$/;

/** no_browser_tests: proven only by unit tests, so not a UI job; no_screenshots: none of its own in its run. */
type Skipped = { job: string; reason: "no_screenshots" | "no_browser_tests" };
export type DesignRunResult =
  | { ok: true; patch: DesignReviewPatch; skipped: Skipped[]; usage: RunUsage }
  | { ok: false; reason: RunRefusal | DesignReviewRefusal; detail: string; skipped: Skipped[]; usage: RunUsage };

export async function designReviewForOutcome(o: {
  outcomeFile: string;
  readOutcome: (file: string) => string;
  factoryRepository: string;
  readFile: (repository: string, path: string) => Promise<string | undefined>;
  readRecords: (repository: string) => Promise<ReadState>;
  /** The run's screenshot archive, as bytes: its index is read, and only what the reviewer asks for is unpacked (J-121). */
  readArchive: (runLink: string) => Promise<{ ok: true; archive: Uint8Array } | { ok: false; reason: ScreenshotRefusal; detail: string }>;
  model: Model;
  caps: RunCaps;
  now: () => Date;
}): Promise<DesignRunResult> {
  const meter = meteredCall(o.model, o.caps, o.now);
  const skipped: Skipped[] = [];
  const refused = (reason: RunRefusal | DesignReviewRefusal, detail: string): DesignRunResult => ({ ok: false, reason, detail, skipped, usage: { ...meter.usage } });
  if (!OUTCOME_FILE.test(o.outcomeFile)) return refused(DESIGN_RUN_REFUSALS.badOutcomePath, `${o.outcomeFile} is not an outcome file in outcomes/`);
  const text = o.readOutcome(o.outcomeFile);
  try {
    parseOutcome(o.outcomeFile, "", text);
  } catch (e) {
    return refused(DESIGN_RUN_REFUSALS.badOutcomePath, (e as Error).message);
  }
  const repository = outcomeRepository(text);
  if (repository === undefined) return refused(DESIGN_RUN_REFUSALS.noRepository, `${o.outcomeFile} has no "Repository: owner/name" line`);
  if (repository.toLowerCase() === o.factoryRepository.toLowerCase()) {
    return refused(DESIGN_RUN_REFUSALS.factoryRepository, `${o.outcomeFile} names this factory repository; a product has its own (ADR-0022)`);
  }
  const graph = await o.readFile(repository, "graph.md");
  if (graph === undefined) return refused(DESIGN_RUN_REFUSALS.notProposed, `${repository} has no graph.md`);
  const prd = prdPathFor(graph, o.outcomeFile);
  if (prd === undefined || !PRD_PATH.test(prd)) return refused(DESIGN_RUN_REFUSALS.notProposed, `${repository}'s graph.md has no PRD in prd/ for ${o.outcomeFile}`);

  let targets: { job: string; runLink: string }[];
  let jobs: { id: string; title: string; criteria: string[]; pursues?: string[] }[];
  let requires = new Map<string, string[]>();
  let mustKnow: string[] = [];
  try {
    const prds = new Map<string, string | undefined>();
    for (const path of prdFiles(graph)) prds.set(path, await o.readFile(repository, path));
    for (const path of jobFilePaths(graph, prds.values())) prds.set(path, await o.readFile(repository, path));
    const prdText = prds.get(prd);
    if (prdText === undefined) return refused(DESIGN_RUN_REFUSALS.notProposed, `${repository} has no ${prd}`);
    jobs = prdJobs(prdText);
    // J-140 follow-up: a new-shape job's criteria are those it pursues.
    if (jobs.some((j) => j.pursues && j.criteria.length === 0)) jobs = resolvePursued(jobs, [prdText, ...prds.values()]);
    const productJobs = parseProductJobs(graph, (p) => prds.get(p));
    requires = new Map(productJobs.map((j) => [j.id, [...j.requires]]));
    const store = await productStore(productJobs, await o.readRecords(repository));
    mustKnow = (await designDismissals(store)).map((d) => `${d.job}: "${d.what}" was dismissed: ${d.reason}`).slice(-MAX_MUST_KNOW);
    const due = await designReviewTargets(store, jobs.map((j) => j.id), PRODUCT_CHECKS, o.now());
    // Only a UI job: one with browser tests (tests/<job>/*.spec.ts, ADR-0024) among the tests that prove it.
    targets = [];
    for (const t of due) {
      const tests = (await store.listEdges({ kind: "proves", dst: t.job })).map((e) => e.src);
      if (tests.some((id) => id.endsWith(".spec.ts"))) targets.push(t);
      else skipped.push({ job: t.job, reason: "no_browser_tests" });
    }
  } catch (e) {
    return refused(DESIGN_RUN_REFUSALS.badProductGraph, (e as Error).message);
  }

  // Every run's archive first, each once, and every target's index from it: a refused read ends the run before any
  // model call. A job's index holds its own screenshots and those of the jobs it requires (ADR-0038 point 5).
  const archives = new Map<string, Uint8Array>();
  const work: { job: { id: string; title: string; criteria: string[] }; runLink: string; index: IndexedScreenshot[] }[] = [];
  for (const t of targets) {
    if (!archives.has(t.runLink)) {
      const read = await o.readArchive(t.runLink);
      if (!read.ok) return refused(DESIGN_RUN_REFUSALS.screenshotsRefused, `${t.job}'s screenshots from ${t.runLink}: ${read.reason}: ${read.detail}`);
      archives.set(t.runLink, read.archive);
    }
    let index: IndexedScreenshot[];
    try {
      index = screenshotIndex(archives.get(t.runLink)!, [t.job, ...(requires.get(t.job) ?? [])]);
    } catch (e) {
      if (e instanceof ArchiveError) return refused(DESIGN_RUN_REFUSALS.screenshotsRefused, `${t.job}'s screenshots from ${t.runLink}: bad_archive: ${e.message}`);
      throw e;
    }
    const job = jobs.find((j) => j.id === t.job);
    if (!index.some((e) => e.job === t.job) || job === undefined) { skipped.push({ job: t.job, reason: "no_screenshots" }); continue; }
    work.push({ job, runLink: t.runLink, index });
  }
  if (work.length === 0) return refused(DESIGN_RUN_REFUSALS.nothingToReview, `no proven job in ${repository} has screenshots to review that no design review has read`);

  const reviews: DesignReviewPatch["reviews"] = [];
  try {
    for (const w of work) {
      const archive = archives.get(w.runLink)!;
      let r: Awaited<ReturnType<typeof reviewDesignByRetrieval>>;
      try {
        r = await reviewDesignByRetrieval({
          intentId: `design:${o.outcomeFile}:${w.job.id}`, job: w.job, outcome: { file: o.outcomeFile, text }, index: w.index, mustKnow,
          view: (names) => unzipFiles(archive, names), call: meter.call,
        });
      } catch (e) {
        if (e instanceof ArchiveError) return refused(DESIGN_RUN_REFUSALS.screenshotsRefused, `${w.job.id}'s screenshots from ${w.runLink}: bad_archive: ${e.message}`);
        throw e;
      }
      if (!r.ok) return refused(r.reason, `${w.job.id}: ${r.detail}`);
      reviews.push({ job: w.job.id, runLink: w.runLink, findings: r.findings.map((f) => ({ what: f.what, why: f.why })), viewed: r.viewed, used: r.used });
    }
  } catch (e) {
    if (e instanceof CapReached) return refused(DESIGN_RUN_REFUSALS.capReached, `the run's ${e.cap} cap was reached`);
    throw e;
  }
  return { ok: true, patch: { repository, outcome: o.outcomeFile, reviews }, skipped, usage: { ...meter.usage } };
}
