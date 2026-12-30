// The coordinator chooses the next intent by code (PRD-001, J-104; kit SPEC sections 3 and 5).
// Frontier (src/coordinator/frontier.ts): unproven jobs whose `requires` are all proven, with no open challenge,
// and under the attempt limit.
// Ranking: `requires` depth (the longest chain of requires below the job), then priority (lower first; none is
// last), then id. Dispatch: the top job as one intent, reusing its open intent if it has one. Brief: assembled by
// code with a size cap; criteria and constraints are always in it, then hints, then facts on the job's anchors that
// are neither superseded nor stale. A fact is stale when a file it is anchored to changed after the commit it was
// observed at (J-402).
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import type { CheckType, GraphNode, GraphStore } from "../store/graph-store.ts";
import { underAnchors } from "../proof/stale.ts";
import { frontierJobs, intentsFor } from "./frontier.ts";

export { ATTEMPT_LIMIT } from "../store/attempts.ts";
export { frontierJobs } from "./frontier.ts";

/** Dispatches the top job on the frontier, or the one asked for if it is there (J-220), as one intent. Reuses the job's open intent if it has one. */
export async function dispatchNext(store: GraphStore, requiredChecks: readonly CheckType[], now: Date, only?: string): Promise<{ jobId: string; intentId: string } | undefined> {
  const ready = await frontierJobs(store, requiredChecks, now);
  const jobId = only === undefined ? ready[0] : ready.find((j) => j === only);
  if (jobId === undefined) return undefined;
  const open = (await intentsFor(store, jobId)).find((i) => i.status === "open");
  if (open) return { jobId, intentId: open.id };
  const job = await store.getNode(jobId);
  const intentId = randomUUID();
  await store.addNode({ id: intentId, graph: "exploration", kind: "intent", title: `Build ${job?.title ?? jobId}`, payload: { createdAt: now.toISOString() } });
  await store.addEdge({ src: intentId, dst: jobId, kind: "spawns" });
  return { jobId, intentId };
}

export interface BriefItem {
  id: string;
  statement: string;
}

export interface Brief {
  intentId: string;
  jobId: string;
  title: string;
  criteria: string[];
  anchors: string[];
  constraints: { id: string; title: string }[];
  hints: BriefItem[];
  facts: (BriefItem & { commit: string })[];
  /** Hints and facts left out by the size cap. */
  omitted: number;
}

export interface BriefOptions {
  /** True when `path` changed after `commit`, or when that cannot be told. */
  changedSince: (commit: string, path: string) => boolean;
  capChars: number;
}

const statementOf = (n: GraphNode) => {
  const s = n.payload?.["statement"];
  return typeof s === "string" ? s : n.title ?? "";
};

export async function buildBrief(store: GraphStore, intentId: string, o: BriefOptions): Promise<Brief> {
  const intent = await store.getNode(intentId);
  if (!intent || intent.kind !== "intent") throw new Error(`no intent ${intentId}`);
  const jobId = (await store.listEdges({ kind: "spawns", src: intentId }))[0]?.dst;
  const job = jobId === undefined ? undefined : await store.getNode(jobId);
  if (!job) throw new Error(`intent ${intentId} was not spawned for a job`);

  const criteria = Array.isArray(job.payload?.["criteria"]) ? (job.payload!["criteria"] as unknown[]).filter((c): c is string => typeof c === "string") : [];
  const anchors = [...new Set([...(await store.listAnchors(job.id)), ...(await store.listAnchors(intentId))])];

  const constraints: Brief["constraints"] = [];
  for (const target of [job.id, intentId]) {
    for (const e of await store.listEdges({ kind: "constrains", dst: target })) {
      const n = await store.getNode(e.src);
      if (n && n.status !== "superseded" && !constraints.some((c) => c.id === n.id)) constraints.push({ id: n.id, title: n.title ?? n.id });
    }
  }

  const onAnchors = async (kind: "hint" | "fact"): Promise<GraphNode[]> => {
    const out: GraphNode[] = [];
    for (const n of await store.listNodes({ graph: "exploration", kind })) {
      if (n.status === "superseded") continue;
      const mine = await store.listAnchors(n.id);
      if (mine.some((a) => anchors.includes(a) || underAnchors(a, anchors))) out.push(n);
    }
    return out;
  };
  const hints = (await onAnchors("hint")).map((n) => ({ id: n.id, statement: statementOf(n) }));
  const facts: Brief["facts"] = [];
  for (const n of await onAnchors("fact")) {
    const commit = n.payload?.["commit"];
    if (typeof commit !== "string") continue;
    const stale = (await store.listAnchors(n.id)).some((a) => o.changedSince(commit, a));
    if (!stale) facts.push({ id: n.id, statement: statementOf(n), commit });
  }

  // Criteria and constraints are always in the brief; hints, then facts, fill what the cap leaves.
  let used = JSON.stringify({ intentId, jobId: job.id, title: job.title, criteria, anchors, constraints }).length;
  const keep = <T extends BriefItem>(items: T[]): { kept: T[]; dropped: number } => {
    const kept: T[] = [];
    for (const it of items) {
      const size = JSON.stringify(it).length;
      if (used + size <= o.capChars) {
        kept.push(it);
        used += size;
      }
    }
    return { kept, dropped: items.length - kept.length };
  };
  const h = keep(hints);
  // The newest fill what is left (J-257); they are shown oldest first.
  const f = keep(facts.reverse());
  f.kept.reverse();
  return {
    intentId, jobId: job.id, title: job.title ?? job.id, criteria, anchors, constraints,
    hints: h.kept, facts: f.kept, omitted: h.dropped + f.dropped,
  };
}

/** Staleness read from git: true when `path` differs between `commit` and HEAD, or when git cannot tell. */
export function gitChangedSince(repo: string): (commit: string, path: string) => boolean {
  return (commit, path) => {
    try {
      execFileSync("git", ["diff", "--quiet", commit, "HEAD", "--", path], { cwd: repo, stdio: "ignore" });
      return false;
    } catch {
      return true;
    }
  };
}
