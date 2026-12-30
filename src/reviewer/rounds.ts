// ADR-0025: the reviewer reviews only untested jobs, for at most two rounds; then the product owner settles what is open (PRD-001 J-103).
// Which jobs the reviewer may read, and which the product owner may revise, decided by code from the product's main
// and its records, never kept anywhere else:
//   - a job with tests on the product's main (tests/<job>/), or with evidence in its records, is not reviewed or
//     revised again: its tests are written ("tested", "has_evidence");
//   - a round of a job is one review the gate recorded that read it. A recorded review is found in the records by its
//     time ("at"): the review record src/reviewer/challenges.ts recordReview writes with the jobs it read, and, for
//     reviews recorded before that record existed, the challenges it opened on the job and the challenges on the job
//     it resolved. A review that changed nothing was not recorded, and is not a round;
//   - after a job's ROUND_LIMIT-th round, the reviewer does not read it again ("rounds_used"). Its open criteria
//     challenges are settled by the product owner's last revision ("last_revision", J-236); those that revision leaves
//     to the owner wait for them ("waiting_for_owner"), and the job is not revised meanwhile. The owner
//     dismisses each one, or sends the job back, which grants it one more round from then on (sendBack below). Only
//     the owner can send a job back, with a reason, and only a job that is waiting;
//   - a job that has used its re-queues is waiting for the owner too (J-115): a send-back resets its count
//     of refused attempts (src/store/attempts.ts).
// Tests: tests/J-103/rounds.test.ts.
import { acceptedTests } from "../store/held-tests.ts";
import { randomUUID } from "node:crypto";
import type { GraphStore } from "../store/graph-store.ts";
import { ADVICE_RECORD, isEscalated, refusedAttempts } from "../store/attempts.ts";
import { challengesRaisedOn } from "../store/challenges.ts";
import { heldByTest } from "../store/same-test.ts";
import { FOR_OWNER_RECORD } from "../product-owner/settle.ts";

export const ROUND_LIMIT = 2;

/** Why a job is not reviewed or revised (ADR-0015). */
export const HOLDS = {
  tested: "tested",
  hasEvidence: "has_evidence",
  roundsUsed: "rounds_used",
  waitingForOwner: "waiting_for_owner",
  /** Not reviewed again; the product owner's last revision settles what is open on it (J-236). */
  lastRevision: "last_revision",
} as const;
export type Hold = (typeof HOLDS)[keyof typeof HOLDS];

/** The reason codes of a send-back (ADR-0015). */
export const SEND_BACK_REFUSALS = {
  unknownJob: "unknown_job",
  notOwner: "not_owner",
  noReason: "no_reason",
  notWaiting: "not_waiting",
} as const;
export type SendBackRefusal = (typeof SEND_BACK_REFUSALS)[keyof typeof SEND_BACK_REFUSALS];

/** The kind of the record a recorded review leaves, naming the jobs it read. */
export const REVIEW_RECORD = "review";
/** The kind of the record of the owner sending a job back for one more round. */
export const SEND_BACK_RECORD = "send-back";

/** An open criteria challenge waiting for the owner. */
export interface WaitingChallenge { id: string; job: string; missing: string }

export interface JobRounds {
  /** Recorded reviews that read the job. */
  rounds: number;
  /** How many times the owner sent it back. */
  sentBack: number;
  /** Recorded reviews that read it since the owner last sent it back; rounds if never. */
  sinceSentBack: number;
  /** The reviewer has used every round the job has: ROUND_LIMIT, or one since the owner last sent it back. */
  used: boolean;
}

const str = (v: unknown): v is string => typeof v === "string" && v !== "";

/** Each job's rounds, counted from the product's records, in the order they were written. */
export async function countRounds(store: GraphStore, jobIds: readonly string[]): Promise<Map<string, JobRounds>> {
  const seen = new Map(jobIds.map((j) => [j, new Set<string>()]));
  const since = new Map<string, Set<string>>();
  const sent = new Map<string, number>();
  const round = (job: unknown, at: unknown) => {
    if (!str(job) || !str(at)) return;
    seen.get(job)?.add(at);
    since.get(job)?.add(at);
  };
  const jobOf = new Map<string, string>();
  for (const n of await store.listNodes({ graph: "exploration" })) {
    const p = n.payload ?? {};
    if (n.kind === REVIEW_RECORD && Array.isArray(p["jobs"])) {
      for (const j of p["jobs"]) round(j, p["at"]);
    } else if (n.kind === "finding" && p["challenge"] === "criteria") {
      if (str(p["jobId"])) jobOf.set(n.id, p["jobId"]);
      round(p["jobId"], p["at"]);
    } else if (n.kind === "challenge-resolution" && p["by"] === "product-owner" && p["how"] === undefined && str(p["challengeId"])) {
      round(jobOf.get(p["challengeId"]), p["at"]);
    } else if (n.kind === SEND_BACK_RECORD && str(p["jobId"]) && seen.has(p["jobId"])) {
      sent.set(p["jobId"], (sent.get(p["jobId"]) ?? 0) + 1);
      since.set(p["jobId"], new Set());
    }
  }
  const out = new Map<string, JobRounds>();
  for (const [job, s] of seen) {
    const sentBack = sent.get(job) ?? 0;
    const sinceSentBack = sentBack > 0 ? since.get(job)!.size : s.size;
    out.set(job, { rounds: s.size, sentBack, sinceSentBack, used: sentBack > 0 ? sinceSentBack >= 1 : s.size >= ROUND_LIMIT });
  }
  return out;
}

/** The open criteria challenges on a job. */
async function openCriteria(store: GraphStore, jobId: string): Promise<WaitingChallenge[]> {
  const out: WaitingChallenge[] = [];
  for (const n of await challengesRaisedOn(store, jobId)) {
    if (n.payload?.["challenge"] !== "criteria") continue;
    const missing = n.payload["missing"];
    out.push({ id: n.id, job: jobId, missing: typeof missing === "string" ? missing : (n.title ?? "") });
  }
  return out;
}

/** How many revisions a job's last challenges get before they wait for the owner after all. */
export const LAST_REVISIONS = 2;

/**
 * J-236: whether the product owner's last revision settles a job's open challenges: its last review says it was the last, no
 * challenge was left to the owner, and that revision has not been made in vain. A review recorded before J-236 does not say so.
 */
async function lastRevisionDue(store: GraphStore, job: string, open: readonly WaitingChallenge[]): Promise<boolean> {
  const nodes = await store.listNodes({ graph: "exploration" });
  if (nodes.some((n) => n.kind === FOR_OWNER_RECORD && open.some((c) => c.id === n.payload?.["challengeId"]))) return false;
  const review = nodes.filter((n) => n.kind === REVIEW_RECORD && (n.payload?.["jobs"] as unknown[] | undefined)?.includes(job)).at(-1)?.payload;
  if (!((review?.["last"] as unknown[] | undefined) ?? []).includes(job)) return false;
  const since = nodes.map((n) => (n.kind === "agent-work" ? n.payload ?? {} : {})).filter((w) => w["role"] === "reviser" && (w["jobs"] as unknown[]).includes(job) && String(w["at"]) > String(review!["at"]));
  return since.length < LAST_REVISIONS;
}

/** The jobs of a review for which it is the last one (J-236): it uses up the rounds they have. */
export async function lastReviewOf(store: GraphStore, jobs: readonly string[]): Promise<string[]> {
  const rounds = await countRounds(store, jobs);
  return jobs.filter((j) => rounds.get(j)!.sentBack > 0 || rounds.get(j)!.rounds + 1 >= ROUND_LIMIT);
}

async function hasEvidence(store: GraphStore, jobId: string): Promise<boolean> {
  for (const e of await store.listEdges({ kind: "proves", dst: jobId })) {
    if ((await store.listEvidence(e.src)).length > 0) return true;
  }
  return false;
}

/**
 * Why each of the given jobs is held from review and revision, if it is: tested (its tests are on the product's
 * main, or accepted and waiting for their code), has_evidence, last_revision (its last revision settles its challenges),
 * waiting_for_owner (rounds used, criteria challenges open that it does not settle) or rounds_used. Jobs not in the map
 * may be reviewed. J-260: `liked` jobs are a version that waits to be taken as the first (waitToBeTaken): their tests and
 * evidence came before any review, so those do not hold them. `waiting` lists the open criteria challenges of the jobs waiting for the owner.
 */
export async function reviewHolds(store: GraphStore, jobIds: readonly string[], tested: ReadonlySet<string>, liked: ReadonlySet<string> = new Set()):
  Promise<{ held: Map<string, Hold>; waiting: WaitingChallenge[] }> {
  const rounds = await countRounds(store, jobIds);
  const held = new Map<string, Hold>();
  const accepted = await acceptedTests(store);
  const waiting: WaitingChallenge[] = [];
  for (const job of jobIds) {
    if (!liked.has(job) && (tested.has(job) || accepted.has(job))) { held.set(job, HOLDS.tested); continue; }
    if (!liked.has(job) && await hasEvidence(store, job)) { held.set(job, HOLDS.hasEvidence); continue; }
    if (!rounds.get(job)!.used) continue;
    const open = await openCriteria(store, job);
    if (open.length > 0 && await lastRevisionDue(store, job, open)) { held.set(job, HOLDS.lastRevision); continue; }
    held.set(job, open.length > 0 ? HOLDS.waitingForOwner : HOLDS.roundsUsed);
    waiting.push(...open);
  }
  return { held, waiting };
}

type OwnerWord = { by: string; reason: string; at: Date };
type Told = { ok: true; id: string } | { ok: false; reason: SendBackRefusal; detail: string };

/** Why this is not the owner speaking, with a reason, of a job in the graph; undefined when it is. */
async function notOwnersWord(store: GraphStore, jobId: string, d: OwnerWord, owner: string): Promise<Extract<Told, { ok: false }> | undefined> {
  const node = await store.getNode(jobId);
  if (node?.graph !== "prd" || node.kind !== "job") return { ok: false, reason: SEND_BACK_REFUSALS.unknownJob, detail: `${jobId} is not a job in the product's graph` };
  if (owner.trim() === "" || d.by.trim().toLowerCase() !== owner.trim().toLowerCase()) {
    return { ok: false, reason: SEND_BACK_REFUSALS.notOwner, detail: "only the owner can send a job back or advise it" };
  }
  if (d.reason.trim() === "") return { ok: false, reason: SEND_BACK_REFUSALS.noReason, detail: "a send-back or advice needs a reason" };
  return undefined;
}

async function record(store: GraphStore, kind: string, jobId: string, d: OwnerWord): Promise<Told> {
  const id = randomUUID();
  await store.addNode({
    id, graph: "exploration", kind, title: `${kind} ${kind === SEND_BACK_RECORD ? "of" : "on"} ${jobId}`,
    payload: { jobId, by: d.by, reason: d.reason, at: d.at.toISOString() },
  });
  return { ok: true, id };
}

/** Sends a job waiting for the owner back for one more round, or, if escalated, for more attempts. Only the owner can, with a reason. */
export async function sendBack(store: GraphStore, jobId: string, d: OwnerWord, ctx: { owner: string; tested?: ReadonlySet<string> }): Promise<Told> {
  const no = await notOwnersWord(store, jobId, d, ctx.owner);
  if (no !== undefined) return no;
  const { held } = await reviewHolds(store, [jobId], ctx.tested ?? new Set());
  if (held.get(jobId) !== HOLDS.waitingForOwner && !(await isEscalated(store, jobId)) && (await heldByTest(store, jobId)) === undefined) {
    return { ok: false, reason: SEND_BACK_REFUSALS.notWaiting, detail: `${jobId} has no challenge waiting for the owner, and has attempts left` };
  }
  return record(store, SEND_BACK_RECORD, jobId, d);
}

/** J-216: tells the next attempts at a refused job what to do, while it has some left. It gives no more of them. */
export async function advise(store: GraphStore, jobId: string, d: OwnerWord, ctx: { owner: string }): Promise<Told> {
  const no = await notOwnersWord(store, jobId, d, ctx.owner);
  if (no !== undefined) return no;
  if ((await refusedAttempts(store, jobId)).length === 0) return { ok: false, reason: SEND_BACK_REFUSALS.notWaiting, detail: `${jobId} has no refused attempt to advise on` };
  if (await isEscalated(store, jobId) || await heldByTest(store, jobId)) return { ok: false, reason: SEND_BACK_REFUSALS.notWaiting, detail: `${jobId} waits for you: send it back instead` };
  return record(store, ADVICE_RECORD, jobId, d);
}

/**
 * The reason of the owner's latest send-back of each of the given jobs, read from the product's records. A job never
 * sent back is not in the map. The revision reads it, so the owner's decision reaches the model (ADR-0025).
 */
export async function sendBackReasons(store: GraphStore, jobIds: readonly string[]): Promise<Map<string, string>> {
  const latest = new Map<string, { at: string; reason: string }>();
  for (const n of await store.listNodes({ graph: "exploration" })) {
    const p = n.payload ?? {};
    if (n.kind !== SEND_BACK_RECORD || !str(p["jobId"]) || !jobIds.includes(p["jobId"]) || !str(p["reason"]) || !str(p["at"])) continue;
    const seen = latest.get(p["jobId"]);
    if (seen === undefined || p["at"] >= seen.at) latest.set(p["jobId"], { at: p["at"], reason: p["reason"] });
  }
  return new Map(jobIds.filter((j) => latest.has(j)).map((j) => [j, latest.get(j)!.reason]));
}

const cell = (s: string) => s.replace(/\|/g, "\\|").replace(/[\r\n]+/g, " ");

/** The step summary's lines on the jobs not reviewed or revised, and the challenges waiting for the owner, by ID. */
export function holdsSummary(skipped: readonly { job: string; reason: Hold }[], waiting: readonly WaitingChallenge[]): string[] {
  const out: string[] = [];
  if (skipped.length > 0) out.push(`Not read again (ADR-0025): ${skipped.map((s) => `${s.job} (\`${s.reason}\`)`).join(", ")}`, "");
  if (waiting.length === 0) return out;
  out.push(`#### ${waiting.length} challenge(s) waiting for the owner`, "",
    "Dismiss each with a reason, or send its job back for one more round (the Product records workflow: dismiss, or send-back).", "",
    "| Challenge | Job | Missing |", "|---|---|---|",
    ...waiting.map((w) => `| \`${w.id}\` | ${w.job} | ${cell(w.missing)} |`), "");
  return out;
}
