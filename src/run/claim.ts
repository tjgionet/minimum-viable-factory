// One intent fits one claim (PRD-001, J-105; kit SPEC section 4, E3). A worker claims one intent and works within
// the claim's turn cap, through a meter that refuses a call over the cap. When the work ends, the gate records the
// facts the worker returned (J-401) and releases the claim with the worker's own report. A worker that ran out of
// turns asks, through a split request that challenges the job, for the product owner to split it; the job leaves
// the frontier until the request is resolved. Its patch, whatever it holds, is not returned: nothing partial merges.
import { addChallenge } from "../store/challenges.ts";
import { randomUUID } from "node:crypto";
import type { ClaimRecord, GraphStore } from "../store/graph-store.ts";
import { recordFacts, type FactInput } from "../gate/facts.ts";
import { CapReached, type MeteredCall, type Model } from "./run.ts";

export interface WorkerOutcome {
  /** The worker's patch, if it has one. Returned for the gate only when the work finished within the claim. */
  patch?: string;
  facts: FactInput[];
  /** Ids of brief facts the worker's trace shows it relied on. */
  reliedOn: string[];
  reportedSuccess: boolean;
}

export type ClaimWork = (intentId: string, call: MeteredCall, store: GraphStore) => Promise<WorkerOutcome>;

export interface ClaimInput {
  intentId: string;
  workerId: string;
  /** Model calls the claim allows. */
  turnCap: number;
  model: Model;
  work: ClaimWork;
  /** Ids of the facts in the worker's brief. */
  brief: string[];
}

export interface ClaimResult {
  outcome: "finished" | "split" | "failed";
  claimId: string;
  turns: number;
  patch?: string;
  factIds: string[];
}

/** Claims that are unreleased and inside their lease. */
export async function liveClaims(store: GraphStore, now: Date): Promise<ClaimRecord[]> {
  return (await store.listClaims()).filter((c) => c.releasedAt === undefined && c.leaseUntil.getTime() > now.getTime());
}

export async function runClaim(store: GraphStore, input: ClaimInput, ctx: { now: Date; leaseMinutes?: number }): Promise<ClaimResult> {
  const intent = await store.getNode(input.intentId);
  if (!intent || intent.kind !== "intent") throw new Error(`no intent ${input.intentId}`);
  const jobId = (await store.listEdges({ kind: "spawns", src: input.intentId }))[0]?.dst;
  if (jobId === undefined) throw new Error(`intent ${input.intentId} was not spawned for a job`);
  if ((await liveClaims(store, ctx.now)).some((c) => c.intentId === input.intentId)) {
    throw new Error(`intent ${input.intentId} already has a live claim`);
  }

  const claimId = randomUUID();
  await store.recordClaim({
    id: claimId, intentId: input.intentId, workerId: input.workerId, claimedAt: ctx.now,
    leaseUntil: new Date(ctx.now.getTime() + (ctx.leaseMinutes ?? 60) * 60_000),
  });

  let turns = 0;
  let capped = false;
  const call: MeteredCall = async (request) => {
    if (turns >= input.turnCap) {
      capped = true;
      throw new CapReached("calls");
    }
    turns++;
    return input.model(request);
  };

  let outcome: WorkerOutcome;
  try {
    outcome = await input.work(input.intentId, call, store);
  } catch {
    await store.releaseClaim(claimId, { releasedAt: ctx.now, reportedSuccess: false });
    return { outcome: "failed", claimId, turns, factIds: [] };
  }

  let factIds: string[] = [];
  try {
    factIds = await recordFacts(store, { intentId: input.intentId, facts: outcome.facts, brief: input.brief, reliedOn: outcome.reliedOn }, { now: ctx.now });
  } catch {
    await store.releaseClaim(claimId, { releasedAt: ctx.now, reportedSuccess: false });
    return { outcome: "failed", claimId, turns, factIds: [] };
  }
  await store.releaseClaim(claimId, { releasedAt: ctx.now, reportedSuccess: outcome.reportedSuccess });

  if (capped) {
    const requestId = randomUUID();
    await store.addNode({
      id: requestId, graph: "exploration", kind: "finding",
      title: `Split ${jobId}: intent ${input.intentId} did not fit its claim of ${input.turnCap} turns`,
      payload: { request: "split", jobId, intentId: input.intentId, turnCap: input.turnCap, facts: factIds },
    });
    await addChallenge(store, requestId, jobId);
    return { outcome: "split", claimId, turns, factIds };
  }
  return { outcome: "finished", claimId, turns, factIds, ...(outcome.patch !== undefined ? { patch: outcome.patch } : {}) };
}
