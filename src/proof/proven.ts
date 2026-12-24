// The proof query (kit SPEC section 7; a port of proven_job_ids in the kit's schema.sql). Code decides what is
// proven; a job's status field is a cache of this answer and is never read here (PRD-002, J-201).
import type { CheckType, Evidence, GraphStore, RequirementWaiver } from "../store/graph-store.ts";
import { replacedCriteria } from "../planning/criteria.ts";
import { provenCriterionIds } from "./tree.ts";

/** J-133: a test file's latest integration record (a failing one, if two share the newest time). */
export function latestIntegrationRun(evidence: readonly Evidence[], stale: (ev: Evidence) => boolean = () => false): Evidence | undefined {
  let best: Evidence | undefined;
  for (const ev of evidence) {
    if (ev.checkType !== "integration" || stale(ev)) continue;
    if (!best || ev.runAt.getTime() > best.runAt.getTime() || (ev.runAt.getTime() === best.runAt.getTime() && !ev.passed)) best = ev;
  }
  return best;
}

/**
 * The ids of the jobs proven under the given required check types, at the given time (which decides whether a
 * waiver is still active). A job is proven when:
 * - for every required check type, at least one proving test's latest run of that type passes and none fails;
 * - no open finding challenges it;
 * - every enterprise requirement it inherits that is not superseded, unless waived, has an enforcing test that
 *   proves the job, whose latest run passes, and no such test whose latest run fails.
 * A proving test whose node is superseded is left out.
 * Two runs of one check at the same time count as a failure if either failed. Evidence that o.stale calls stale is
 * left out (J-112: stale `human` evidence does not count toward proof; src/proof/stale.ts staleEvidence).
 */
export async function provenJobIds(store: GraphStore, requiredChecks: readonly CheckType[], now: Date,
  o: { stale?: (testNode: string, evidence: Evidence) => boolean } = {}): Promise<string[]> {
  if (requiredChecks.length === 0) throw new Error("no required check types: every job would be proven with no evidence");

  const latest = new Map<string, Map<CheckType, boolean>>();
  async function latestOf(testNode: string): Promise<Map<CheckType, boolean>> {
    let byType = latest.get(testNode);
    if (byType) return byType;
    const newest = new Map<CheckType, { at: number; passed: boolean }>();
    for (const ev of await store.listEvidence(testNode)) {
      if (o.stale?.(testNode, ev)) continue;
      const at = ev.runAt.getTime();
      const seen = newest.get(ev.checkType);
      if (!seen || at > seen.at) newest.set(ev.checkType, { at, passed: ev.passed });
      else if (at === seen.at && !ev.passed) seen.passed = false;
    }
    byType = new Map([...newest].map(([type, run]) => [type, run.passed]));
    latest.set(testNode, byType);
    return byType;
  }

  async function latestIntegration(testNode: string): Promise<Evidence | undefined> {
    return latestIntegrationRun(await store.listEvidence(testNode), (ev) => o.stale?.(testNode, ev) === true);
  }
  let replacedSet: Set<string> | undefined;
  const replacedOnce = async () => (replacedSet ??= await replacedCriteria(store));
  let provenCriteria: Set<string> | undefined;
  const provenCriteriaOnce = async () => (provenCriteria ??= new Set(await provenCriterionIds(store, requiredChecks, now, o)));

  const proven: string[] = [];
  for (const job of await store.listNodes({ graph: "prd", kind: "job" })) {
    if (await isProven(job.id)) proven.push(job.id);
  }
  return proven;

  async function isProven(jobId: string): Promise<boolean> {
    for (const challenge of await store.listEdges({ kind: "challenges", dst: jobId })) {
      if ((await store.getNode(challenge.src))?.status === "open") return false;
    }

    // A superseded test, such as a file gone from the product's main, proves nothing (J-111; the kit leaves
    // superseded items out, SPEC section 5).
    const provingTests: string[] = [];
    for (const e of await store.listEdges({ kind: "proves", dst: jobId })) {
      if ((await store.getNode(e.src))?.status !== "superseded") provingTests.push(e.src);
    }
    const runs = await Promise.all(provingTests.map(async (t) => ({ test: t, latest: await latestOf(t) })));

    for (const check of requiredChecks) {
      const results = runs.map((r) => r.latest.get(check)).filter((p) => p !== undefined);
      if (!results.includes(true) || results.includes(false)) return false;
    }

    // J-133, J-136 (ADR-0045 point 3): once the proving tests' latest integration records name criteria, the job is
    // proven only if it pursues at least one live criterion and every one it pursues is proven (src/proof/tree.ts, the
    // kit's proven_criterion_ids): every test naming it green, from any job. Records from before J-133 name none, and
    // keep the rule above alone.
    const named = await Promise.all(provingTests.map((t) => latestIntegration(t)));
    if (named.some((e) => e?.criteria !== undefined)) {
      const replaced = await replacedOnce();
      let pursued = (await store.listEdges({ kind: "pursues", src: jobId })).map((e) => e.dst);
      if (pursued.length === 0) pursued = (await store.listNodes({ graph: "prd", kind: "criterion" })).filter((c) => c.payload?.["job"] === jobId).map((c) => c.id);
      const live = pursued.filter((c) => !replaced.has(c));
      if (live.length === 0) return false;
      const proven = await provenCriteriaOnce();
      if (!live.every((c) => proven.has(c))) return false;
    }

    const waivers = await store.listWaivers(jobId);
    for (const inherit of await store.listEdges({ kind: "inherits", src: jobId })) {
      const requirement = await store.getNode(inherit.dst);
      if (!requirement || requirement.status === "superseded") continue;
      if (waivers.some((w) => countsAsWaiver(w, requirement.payload?.["owner"], now) && w.requirementId === requirement.id)) continue;

      const enforcing = new Set((await store.listEdges({ kind: "enforces", dst: requirement.id })).map((e) => e.src));
      const results = runs.filter((r) => enforcing.has(r.test)).flatMap((r) => [...r.latest.values()]);
      if (!results.includes(true) || results.includes(false)) return false;
    }
    return true;
  }
}

/**
 * A waiver counts until it expires, only with a reason, and only if the requirement's owner approved it
 * (ADR-0016 rule 3, J-602). Requirements loaded from enterprise/ always record an owner; a requirement node with
 * no recorded owner takes the waiver's approver as given, as the kit's samples do.
 */
function countsAsWaiver(w: RequirementWaiver, owner: unknown, now: Date): boolean {
  if (w.expiresAt.getTime() <= now.getTime()) return false;
  if (w.reason.trim() === "") return false;
  return typeof owner !== "string" || w.approvedBy === owner;
}
