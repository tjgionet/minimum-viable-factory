// The frontier (PRD-001 J-104; kit SPEC section 5): unproven jobs whose `requires` are all proven, with no open
// challenge, and under the attempt limit, ranked red on main first (a proving test's latest run fails), then by
// `requires` depth, then priority (lower first; none is last), then id. Proof is the proof query's answer (J-201). Kept apart from the coordinator so the console (J-705) can show the
// same frontier without the coordinator's git access.
import { pendingReplacements } from "../planning/criteria.ts";
import type { CheckType, GraphNode, GraphStore } from "../store/graph-store.ts";
import { provenJobIds } from "../proof/proven.ts";
import { isEscalated } from "../store/attempts.ts";
import { deliveredJobIds } from "../store/deliveries.ts";

export const ATTEMPT_LIMIT = 3;

export async function frontierJobs(store: GraphStore, requiredChecks: readonly CheckType[], now: Date): Promise<string[]> {
  const jobs = await store.listNodes({ graph: "prd", kind: "job" });
  // J-148 (ADR-0047 points 2 and 3): a job is not proven; it is delivered. The frontier holds jobs not yet delivered
  // whose requires are delivered, and, as a follow-up (kit SPEC section 3), a delivered job whose work no longer holds:
  // a criterion it pursued is not proven (or, for a job with no criteria, its tests or inherited requirements fail).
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

  const held = new Set((await pendingReplacements(store as never, "criterion")).map((p) => p.by.split("#")[0]!));
  const eligible: GraphNode[] = [];
  for (const j of jobs) {
    if (j.payload?.["history"] === true) continue; // J-147: a job that left graph.md is history
    if (proven.has(j.id)) continue;
    if (!(requires.get(j.id) ?? []).every((r) => met.has(r))) continue;
    if (await openChallenge(store, j.id)) continue;
    if ((await failedAttempts(store, j.id)) >= ATTEMPT_LIMIT) continue;
    // A product job the gate refused three times waits for the owner (J-115, kit E9 interim).
    if (await isEscalated(store, j.id)) continue;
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

async function openChallenge(store: GraphStore, jobId: string): Promise<boolean> {
  for (const e of await store.listEdges({ kind: "challenges", dst: jobId })) {
    if ((await store.getNode(e.src))?.status === "open") return true;
  }
  return false;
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
