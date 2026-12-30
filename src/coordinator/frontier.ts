// The frontier (PRD-001 J-104; kit SPEC section 5): unproven jobs whose `requires` are all proven, with no open
// challenge, and under the attempt limit, ranked red on main first (a proving test's latest run fails), then by
// `requires` depth, then priority (lower first; none is last), then id. Proof is the proof query's answer (J-201). Kept apart from the coordinator so the console (J-705) can show the
// same frontier without the coordinator's git access.
import { pendingReplacements, replacedCriteria } from "../planning/criteria.ts";
import type { CheckType, GraphNode, GraphStore } from "../store/graph-store.ts";
import { provenJobIds } from "../proof/proven.ts";
import { provenCriterionIds } from "../proof/tree.ts";
import { ATTEMPT_LIMIT, isEscalated } from "../store/attempts.ts";
import { heldByTest } from "../store/same-test.ts";
import { isChallenged, pursuedCriteria } from "../store/challenges.ts";
import { deliveredJobIds, lastDelivered } from "../store/deliveries.ts";


export async function frontierJobs(store: GraphStore, requiredChecks: readonly CheckType[], now: Date): Promise<string[]> {
  const jobs = await store.listNodes({ graph: "prd", kind: "job" });
  // J-148 (ADR-0047 points 2 and 3): a job is not proven; it is delivered. The frontier holds jobs not yet delivered
  // whose requires are delivered, and, as a follow-up (kit SPEC section 3), a delivered job whose work no longer holds:
  // a criterion it pursued is not proven (or, for a job with no criteria, its tests fail).
  // Nothing is recorded: whether work holds is computed each time from the evidence.
  const delivered = new Set(await deliveredJobIds(store, requiredChecks));
  const holding = new Set(await provenJobIds(store, requiredChecks, now));
  const proven = new Set([...delivered].filter((j) => holding.has(j)));
  const met = delivered;
  const requires = new Map<string, string[]>();
  for (const j of jobs) requires.set(j.id, (await store.listEdges({ kind: "requires", src: j.id })).map((e) => e.dst));

  const depthMemo = new Map<string, number>();
  const depth = (id: string, seen: Set<string> = new Set()): number => {
    if (depthMemo.has(id)) return depthMemo.get(id)!;
    if (seen.has(id)) return Infinity; // a cycle: never reached, since its jobs cannot all be proven
    seen.add(id);
    const d = Math.max(0, ...(requires.get(id) ?? []).map((r) => depth(r, seen) + 1));
    seen.delete(id);
    depthMemo.set(id, d);
    return d;
  };

  const returns = await returning(store, jobs.filter((j) => j.payload?.["history"] !== true).map((j) => j.id), delivered, requiredChecks, now);
  const held = new Set((await pendingReplacements(store as never, "criterion")).map((p) => p.by.split("#")[0]!));
  const eligible: GraphNode[] = [];
  for (const j of jobs) {
    if (j.payload?.["history"] === true) continue; // J-147: a job that left graph.md is history
    if (proven.has(j.id)) continue;
    if (delivered.has(j.id) && !(await returns(j.id))) continue;
    if (!(requires.get(j.id) ?? []).every((r) => met.has(r))) continue;
    if (await isChallenged(store, j.id)) continue;
    if ((await failedAttempts(store, j.id)) >= ATTEMPT_LIMIT) continue;
    // A product job that has used its re-queues waits for the owner (J-115, J-184).
    if (await isEscalated(store, j.id)) continue;
    // J-253: so does one whose test the operator found wrong.
    if (await heldByTest(store, j.id)) continue;
    // J-127 (ADR-0042): a job whose PRD replaces an earlier criterion waits for the owner's yes.
    if (held.has(j.id)) continue;
    eligible.push(j);
  }
  // A job red on main (a proving test's latest run fails: tests merged before their code, or a job reopened by a
  // regression) makes every other job's code fail the product's checks too, so red jobs rank first.
  const red = new Set<string>();
  for (const j of eligible) if (await isRedOnMain(store, j.id)) red.add(j.id);
  const priority = (j: GraphNode) => {
    const p = j.payload?.["priority"];
    return typeof p === "number" && Number.isFinite(p) ? p : Infinity;
  };
  return eligible
    .sort((a, b) => Number(red.has(b.id)) - Number(red.has(a.id)) || depth(a.id) - depth(b.id) || priority(a) - priority(b) || a.id.localeCompare(b.id))
    .map((j) => j.id);
}

/** Whether one of the job's proving tests, not superseded, has a failing latest run of any check type. */
async function isRedOnMain(store: GraphStore, jobId: string, checks?: readonly CheckType[]): Promise<boolean> {
  for (const e of await store.listEdges({ kind: "proves", dst: jobId })) {
    if ((await store.getNode(e.src))?.status === "superseded") continue;
    const newest = new Map<string, { at: number; passed: boolean }>();
    for (const ev of await store.listEvidence(e.src)) {
      if (checks && !checks.includes(ev.checkType)) continue;
      const at = ev.runAt.getTime();
      const seen = newest.get(ev.checkType);
      if (!seen || at > seen.at) newest.set(ev.checkType, { at, passed: ev.passed });
      else if (at === seen.at && !ev.passed) seen.passed = false;
    }
    if ([...newest.values()].some((r) => !r.passed)) return true;
  }
  return false;
}

/**
 * J-184 (ADR-0050 point 3): whether a delivered job whose work no longer holds comes back. For a criterion that is not
 * proven, none does while a job not yet delivered pursues it, and otherwise only the one delivered last. A job whose
 * criteria are all proven, or that has none, fails for a reason of its own, and comes back for it.
 */
async function returning(store: GraphStore, jobs: readonly string[], delivered: ReadonlySet<string>, requiredChecks: readonly CheckType[], now: Date): Promise<(job: string) => Promise<boolean>> {
  const proven = new Set(await provenCriterionIds(store, requiredChecks, now));
  const replaced = await replacedCriteria(store as never);
  const later = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true });
  return async (job) => {
    const open = (await pursuedCriteria(store, job)).filter((c) => !proven.has(c) && !replaced.has(c));
    if (open.length === 0) return true;
    for (const c of open) {
      const pursuers = (await store.listEdges({ kind: "pursues", dst: c })).map((e) => e.src).filter((j) => jobs.includes(j));
      if (pursuers.some((j) => !delivered.has(j))) continue;
      const when = new Map(await Promise.all(pursuers.map(async (j) => [j, (await lastDelivered(store, j)) ?? ""] as const)));
      const last = pursuers.sort((a, b) => (when.get(a)! < when.get(b)! ? -1 : when.get(a)! > when.get(b)! ? 1 : later(a, b))).at(-1);
      if (last === job) return true;
    }
    return false;
  };
}

export async function intentsFor(store: GraphStore, jobId: string): Promise<GraphNode[]> {
  const out: GraphNode[] = [];
  for (const e of await store.listEdges({ kind: "spawns", dst: jobId })) {
    const n = await store.getNode(e.src);
    if (n?.kind === "intent") out.push(n);
  }
  return out;
}

async function failedAttempts(store: GraphStore, jobId: string): Promise<number> {
  return (await intentsFor(store, jobId)).filter((i) => i.status === "failed").length;
}
