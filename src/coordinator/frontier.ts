// The frontier (PRD-001 J-104; kit SPEC section 5): unproven jobs whose `requires` are all proven, with no open
// challenge, and under the attempt limit, ranked by `requires` depth, then priority (lower first; none is last), then
// id. Proof is the proof query's answer (J-201). Kept apart from the coordinator so the console (J-705) can show the
// same frontier without the coordinator's git access.
import type { CheckType, GraphNode, GraphStore } from "../store/graph-store.ts";
import { provenJobIds } from "../proof/proven.ts";
import { isEscalated } from "../store/attempts.ts";

export const ATTEMPT_LIMIT = 3;

export async function frontierJobs(store: GraphStore, requiredChecks: readonly CheckType[], now: Date): Promise<string[]> {
  const jobs = await store.listNodes({ graph: "prd", kind: "job" });
  const proven = new Set(await provenJobIds(store, requiredChecks, now));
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

  const eligible: GraphNode[] = [];
  for (const j of jobs) {
    if (proven.has(j.id)) continue;
    if (!(requires.get(j.id) ?? []).every((r) => proven.has(r))) continue;
    if (await openChallenge(store, j.id)) continue;
    if ((await failedAttempts(store, j.id)) >= ATTEMPT_LIMIT) continue;
    // A product job the gate refused three times waits for the owner (J-115, kit E9 interim).
    if (await isEscalated(store, j.id)) continue;
    eligible.push(j);
  }
  const priority = (j: GraphNode) => {
    const p = j.payload?.["priority"];
    return typeof p === "number" && Number.isFinite(p) ? p : Infinity;
  };
  return eligible
    .sort((a, b) => depth(a.id) - depth(b.id) || priority(a) - priority(b) || a.id.localeCompare(b.id))
    .map((j) => j.id);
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
