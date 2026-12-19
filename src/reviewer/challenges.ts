// J-103: recording the reviewer's challenges, and closing them (PRD-001; ADR-0005, ADR-0022; kit E1).
// Where they live: in the product's own records (ADR-0022 point 3), the same GraphStore as the product's jobs and
// evidence, so the frontier and the proof query read them with everything else they decide on. A challenge has the
// representation every challenge has (src/gate/validate.ts, src/run/claim.ts): an open "finding" node in the
// exploration graph, with a "challenges" edge to its job. While it is open the frontier skips the job and the proof
// query refuses it.
// A challenge closes in one of two ways, each kept as a record that "supersedes" it:
//   resolved by the product owner: the job's criteria changed, and the reviewer has read the new ones. The next
//     review of a job resolves its open criteria challenges raised against other criteria; whatever that review
//     raises is recorded anew, so a gap the change did not close still holds the job.
//   dismissed by the owner, with a reason. No one else can dismiss one.
// A review that opens or resolves anything also leaves a review record naming every job it read, so its rounds can be
// counted (ADR-0025, src/reviewer/rounds.ts).
// Tests: tests/J-103/challenges.test.ts.
import { randomUUID } from "node:crypto";
import type { GraphNode, GraphStore } from "../store/graph-store.ts";
import type { Challenge, ReviewedJob } from "./reviewer.ts";
import { REVIEW_RECORD } from "./rounds.ts";

export const CHALLENGE_REFUSALS = {
  unknownJob: "unknown_job",
  notAChallenge: "not_a_challenge",
  notOpen: "not_open",
  notOwner: "not_owner",
  noReason: "no_reason",
} as const;
export type ChallengeRefusal = (typeof CHALLENGE_REFUSALS)[keyof typeof CHALLENGE_REFUSALS];
export type ChallengeRefused = { ok: false; reason: ChallengeRefusal; detail: string };

/** Marks a finding as raised by the criteria review, so a review never closes another kind of challenge. */
const CRITERIA = "criteria";
const MAX_TITLE = 200;

const refuse = (reason: ChallengeRefusal, detail: string): ChallengeRefused => ({ ok: false, reason, detail });
const sameCriteria = (a: unknown, b: readonly string[]) =>
  Array.isArray(a) && a.length === b.length && a.every((c, i) => c === b[i]);

/** The challenge nodes on a job that are open. */
export async function openChallenges(store: GraphStore, jobId: string): Promise<GraphNode[]> {
  const out: GraphNode[] = [];
  for (const e of await store.listEdges({ kind: "challenges", dst: jobId })) {
    const n = await store.getNode(e.src);
    if (n?.status === "open") out.push(n);
  }
  return out;
}

/**
 * Records one review of some of a product's jobs: resolves each reviewed job's open criteria challenges raised
 * against other criteria, then opens what the review raised that is not already open. Refuses, writing nothing, if a
 * reviewed job is not a job in the store or a challenge names a job the review did not read.
 */
export async function recordReview(store: GraphStore, review: { jobs: readonly ReviewedJob[]; challenges: readonly Challenge[] }, at: Date):
  Promise<{ ok: true; opened: string[]; resolved: string[] } | ChallengeRefused> {
  for (const j of review.jobs) {
    const node = await store.getNode(j.id);
    if (node?.graph !== "prd" || node.kind !== "job") return refuse(CHALLENGE_REFUSALS.unknownJob, `${j.id} is not a job in the product's graph`);
  }
  const reviewed = new Map(review.jobs.map((j) => [j.id, j]));
  const stray = review.challenges.find((c) => !reviewed.has(c.job));
  if (stray) return refuse(CHALLENGE_REFUSALS.unknownJob, `a challenge names ${stray.job}, which this review did not read`);

  const resolved: string[] = [];
  const stillOpen: GraphNode[] = [];
  for (const job of reviewed.values()) {
    for (const c of await openChallenges(store, job.id)) {
      if (c.payload?.["challenge"] !== CRITERIA) continue;
      if (sameCriteria(c.payload["criteria"], job.criteria)) {
        stillOpen.push(c);
        continue;
      }
      await close(store, c.id, "challenge-resolution", { by: "product-owner", criteria: [...job.criteria], at: at.toISOString() });
      resolved.push(c.id);
    }
  }

  const opened: string[] = [];
  for (const c of review.challenges) {
    if (stillOpen.some((n) => n.payload?.["jobId"] === c.job && n.payload?.["missing"] === c.missing)) continue;
    const id = randomUUID();
    const title = `${c.job}: ${c.missing}`;
    await store.addNode({
      id, graph: "exploration", kind: "finding",
      title: title.length > MAX_TITLE ? `${title.slice(0, MAX_TITLE - 1)}…` : title,
      payload: { challenge: CRITERIA, jobId: c.job, missing: c.missing, why: c.why, criteria: [...reviewed.get(c.job)!.criteria], at: at.toISOString() },
    });
    await store.addEdge({ src: id, dst: c.job, kind: "challenges" });
    stillOpen.push((await store.getNode(id))!);
    opened.push(id);
  }
  // A recorded review is a round for each job it read (ADR-0025, src/reviewer/rounds.ts), so it names them all. A
  // review that changed nothing is not recorded.
  if (opened.length > 0 || resolved.length > 0) {
    await store.addNode({
      id: randomUUID(), graph: "exploration", kind: REVIEW_RECORD, title: `review of ${[...reviewed.keys()].join(", ")}`,
      payload: { jobs: [...reviewed.keys()], at: at.toISOString() },
    });
  }
  return { ok: true, opened, resolved };
}

/** Dismisses an open challenge. Only the owner can, and only with a reason. */
export async function dismissChallenge(store: GraphStore, challengeId: string, d: { by: string; reason: string; at: Date }, ctx: { owner: string }):
  Promise<{ ok: true } | ChallengeRefused> {
  const node = await store.getNode(challengeId);
  const challenged = node ? await store.listEdges({ kind: "challenges", src: challengeId }) : [];
  if (!node || challenged.length === 0) return refuse(CHALLENGE_REFUSALS.notAChallenge, `${challengeId} is not a challenge`);
  if (node.status !== "open") return refuse(CHALLENGE_REFUSALS.notOpen, `${challengeId} is not open`);
  if (ctx.owner.trim() === "" || d.by.trim().toLowerCase() !== ctx.owner.trim().toLowerCase()) {
    return refuse(CHALLENGE_REFUSALS.notOwner, "only the owner can dismiss a challenge");
  }
  if (d.reason.trim() === "") return refuse(CHALLENGE_REFUSALS.noReason, "a dismissal needs a reason");
  await close(store, challengeId, "challenge-dismissal", { by: d.by, reason: d.reason, at: d.at.toISOString() });
  return { ok: true };
}

/** Closes a challenge with a record that supersedes it. */
async function close(store: GraphStore, challengeId: string, kind: string, payload: Record<string, unknown>): Promise<void> {
  const id = randomUUID();
  await store.addNode({ id, graph: "exploration", kind, title: `${kind} of ${challengeId}`, payload: { challengeId, ...payload } });
  await store.addEdge({ src: id, dst: challengeId, kind: "supersedes" });
  await store.setStatus(challengeId, "superseded");
}
