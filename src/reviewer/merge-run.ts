// J-110 (ADR-0030): the reporter's run for one outcome's product. It reads the product's graph, PRD and records,
// applies code's exact merge to its own copy (the gate does the same, for real, when it merges), and shows the
// reporter the design findings still open, in one metered call. It returns the groups as data and writes nothing.
// Tests: tests/J-110/merge-run.test.ts.
import { CapReached, type Model, type RunCaps } from "../run/run.ts";
import type { RunUsage } from "../store/graph-store.ts";
import type { ReadState } from "../store/records.ts";
import { meteredCall } from "../product-owner/propose-run.ts";
import { outcomeRepository } from "../product-owner/product-owner.ts";
import { parseOutcome } from "../outcomes/parse.ts";
import { parseProductJobs, jobFilePaths, prdFiles, productStore } from "../build-job/product-jobs.ts";
import { prdPathFor } from "./review-run.ts";
import { mergeExactDuplicates, openDesignFindings } from "../store/design-findings.ts";
import { staleDesignFindings, type ChangedSince } from "../proof/stale.ts";
import { proposeMerges, REPORTER_REFUSALS } from "./reporter.ts";
import type { MergePatch } from "./merge-patch.ts";

export const MERGE_RUN_REFUSALS = {
  badOutcomePath: "bad_outcome_path",
  noRepository: "no_repository",
  factoryRepository: "factory_repository",
  notProposed: "not_proposed",
  badProductGraph: "bad_product_graph",
  nothingToMerge: "nothing_to_merge",
  capReached: "cap_reached",
} as const;
type Refusal = (typeof MERGE_RUN_REFUSALS)[keyof typeof MERGE_RUN_REFUSALS] | (typeof REPORTER_REFUSALS)["badOutput"];

const OUTCOME_FILE = /^outcomes\/[a-z0-9][a-z0-9-]{0,99}\.md$/;

export async function proposeMergesForOutcome(o: {
  outcomeFile: string;
  readOutcome: (file: string) => string;
  factoryRepository: string;
  readFile: (repository: string, path: string) => Promise<string | undefined>;
  readRecords: (repository: string) => Promise<ReadState>;
  model: Model;
  caps: RunCaps;
  now: () => Date;
  /** The files changed on a product's main since a commit (J-112). Without it, no finding is taken as stale. */
  changedSince?: (repository: string) => ChangedSince;
}): Promise<{ ok: true; patch: MergePatch; exact: number; shown: number; usage: RunUsage } | { ok: false; reason: Refusal; detail: string; usage: RunUsage }> {
  const meter = meteredCall(o.model, o.caps, o.now);
  const refused = (reason: Refusal, detail: string) => ({ ok: false as const, reason, detail, usage: { ...meter.usage } });
  if (!OUTCOME_FILE.test(o.outcomeFile)) return refused(MERGE_RUN_REFUSALS.badOutcomePath, `${o.outcomeFile} is not an outcome file in outcomes/`);
  const text = o.readOutcome(o.outcomeFile);
  try {
    parseOutcome(o.outcomeFile, "", text);
  } catch (e) {
    return refused(MERGE_RUN_REFUSALS.badOutcomePath, (e as Error).message);
  }
  const repository = outcomeRepository(text);
  if (repository === undefined) return refused(MERGE_RUN_REFUSALS.noRepository, `${o.outcomeFile} has no "Repository: owner/name" line`);
  if (repository.toLowerCase() === o.factoryRepository.toLowerCase()) return refused(MERGE_RUN_REFUSALS.factoryRepository, "a product has its own repository (ADR-0022)");
  const graph = await o.readFile(repository, "graph.md");
  if (graph === undefined || prdPathFor(graph, o.outcomeFile) === undefined) return refused(MERGE_RUN_REFUSALS.notProposed, `${repository}'s graph.md has no PRD for ${o.outcomeFile}`);

  let findings;
  let exact = 0;
  try {
    const prds = new Map<string, string | undefined>();
    for (const path of prdFiles(graph)) prds.set(path, await o.readFile(repository, path));
    for (const path of jobFilePaths(graph, prds.values())) prds.set(path, await o.readFile(repository, path));
    const store = await productStore(parseProductJobs(graph, (p) => prds.get(p)), await o.readRecords(repository));
    // Code's merge first, on this run's own copy, as the gate will make it: the reporter sees only what code could
    // not merge, and no stale finding (J-112). Stale is told after the merge, so a newer finding confirms an older one.
    exact = (await mergeExactDuplicates(store, o.now())).reduce((n, m) => n + m.merged.length, 0);
    const stale = o.changedSince !== undefined ? await staleDesignFindings(store, o.changedSince(repository)) : new Set<string>();
    findings = await openDesignFindings(store, { stale });
  } catch (e) {
    return refused(MERGE_RUN_REFUSALS.badProductGraph, (e as Error).message);
  }
  if (findings.length === 0) return refused(MERGE_RUN_REFUSALS.nothingToMerge, `${repository} has no open design finding`);
  try {
    const r = await proposeMerges({ intentId: `report:${o.outcomeFile}`, findings, call: meter.call });
    if (!r.ok) return refused(r.reason, r.detail);
    return { ok: true, patch: { repository, groups: r.groups }, exact, shown: findings.length, usage: { ...meter.usage } };
  } catch (e) {
    if (e instanceof CapReached) return refused(MERGE_RUN_REFUSALS.capReached, `the run's ${e.cap} cap was reached`);
    throw e;
  }
}
