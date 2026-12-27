// J-185 (ADR-0050 point 4; kit 0.21.0): a challenge is to a criterion. An open finding with a "challenges" edge holds
// every job that pursues the criterion, and its proof. A challenge recorded before that names a job, and still holds
// it. Every reader and writer of challenges goes through here. Tests: tests/J-185.
import type { GraphNode, GraphStore } from "./graph-store.ts";

/** The live criteria a job pursues, in the job's own order. */
export async function pursuedCriteria(store: GraphStore, job: string): Promise<string[]> {
  const out: string[] = [];
  for (const e of await store.listEdges({ kind: "pursues", src: job })) {
    const c = await store.getNode(e.dst);
    if (c?.kind === "criterion" && c.status !== "superseded" && !out.includes(c.id)) out.push(c.id);
  }
  return out;
}

/**
 * What a challenge raised while reading a job is to: the criterion at `place` in the job's list (from 1), or, when it
 * names none, each criterion the job pursues. A job with no criterion in the store is challenged itself, so that a
 * challenge always holds something.
 */
export async function challengeTargets(store: GraphStore, job: string, place?: number): Promise<string[]> {
  const pursued = await pursuedCriteria(store, job);
  const named = place === undefined ? undefined : pursued[place - 1];
  return named !== undefined ? [named] : pursued.length > 0 ? pursued : [job];
}

/** Records that an open finding, already in the store, challenges what it is about. */
export async function addChallenge(store: GraphStore, finding: string, job: string, place?: number): Promise<void> {
  for (const dst of await challengeTargets(store, job, place)) await store.addEdge({ src: finding, dst, kind: "challenges" });
}

async function openChallenges(store: GraphStore, holds: (finding: GraphNode, target: string) => boolean): Promise<GraphNode[]> {
  const out = new Map<string, GraphNode>();
  for (const e of await store.listEdges({ kind: "challenges" })) {
    if (out.has(e.src)) continue;
    const n = await store.getNode(e.src);
    if (n?.status === "open" && holds(n, e.dst)) out.set(n.id, n);
  }
  return [...out.values()];
}

/** The open challenges raised while reading this job (payload.jobId), whatever became of the criterion since. */
export async function challengesRaisedOn(store: GraphStore, job: string): Promise<GraphNode[]> {
  const pursued = new Set(await pursuedCriteria(store, job));
  return openChallenges(store, (n, target) => {
    const raisedOn = n.payload?.["jobId"];
    return target === job || raisedOn === job || (raisedOn === undefined && pursued.has(target));
  });
}

/** Whether an open challenge holds this job: one raised on it, or one on a criterion it pursues, whoever raised it. */
export async function isChallenged(store: GraphStore, job: string): Promise<boolean> {
  const pursued = new Set(await pursuedCriteria(store, job));
  return (await openChallenges(store, (n, target) => target === job || n.payload?.["jobId"] === job || pursued.has(target))).length > 0;
}
