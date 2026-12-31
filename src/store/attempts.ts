// J-115 (ADR-0033; kit E9, interim control): refused implementation attempts in a product's records. The gate records
// each implementation it refuses for the agent's own work (src/gate/attempt-records.ts). A job that has used its
// re-queues (J-184, ADR-0050) is escalated: the frontier no longer picks it, and the owner's list (the status page)
// shows it with its refusals. A delivery starts the count again, and so does the owner's send-back
// (src/reviewer/rounds.ts sendBack); a test fix or a dismissal of the escalation is recorded as a send-back whose
// reason says so. Tests: tests/J-115, tests/J-184.
import { randomUUID } from "node:crypto";
import type { GraphStore } from "./graph-store.ts";
import { checkFact, type AttemptFact } from "../gate/attempt-fact.ts";
import { DELIVERY, lastDelivered } from "./deliveries.ts";

export const REFUSED_ATTEMPT = "refused-attempt";
/** The gate's refusals of the agent's own work. A main that moved, or a check still running, is not an attempt. */
export const COUNTED_REFUSALS: readonly string[] = ["check_failed", "bad_patch"];
/** How many times in a row a job comes back before it waits for the owner (ADR-0050; kit SPEC section 4). */
export const REQUEUE_LIMIT = 5;
/** The attempts of a job never delivered: its first pass, which is not a re-queue, and its re-queues. */
export const ATTEMPT_LIMIT = REQUEUE_LIMIT + 1;
// The owner's send-back record (src/reviewer/rounds.ts SEND_BACK_RECORD), named here so the store does not import the reviewer.
const SEND_BACK_RECORD = "send-back";
/** J-216: what the owner tells a job's next attempts while it has some left. It does not start the count again. */
export const ADVICE_RECORD = "advice";

/** fact: what the attempt learned, from CI's own report (J-117, ADR-0035), when the gate could gather it. */
export interface RefusedAttempt { id: string; reason: string; detail: string; pr?: string; at: string; fact?: AttemptFact; /** J-240: the job's tests were refused, not its code. */ stage?: "tests" }

const str = (v: unknown): v is string => typeof v === "string" && v !== "";

/** Records one refused attempt. Throws, writing nothing, for a job not in the graph or a reason not counted. */
export async function recordRefusedAttempt(store: GraphStore, r: { job: string; reason: string; detail: string; pr?: string; at: Date; fact?: AttemptFact; stage?: "tests" | undefined }): Promise<string> {
  const job = await store.getNode(r.job);
  if (job?.graph !== "prd" || job.kind !== "job") throw new Error(`${r.job} is not a job in the product's graph`);
  if (!COUNTED_REFUSALS.includes(r.reason)) throw new Error(`${r.reason} is not a refusal of the agent's work (${COUNTED_REFUSALS.join(", ")})`);
  if (r.fact !== undefined) checkFact(r.fact);
  const id = randomUUID();
  await store.addNode({
    id, graph: "exploration", kind: REFUSED_ATTEMPT, title: `refused attempt at ${r.job}`.slice(0, 200),
    payload: { jobId: r.job, reason: r.reason, detail: r.detail, ...(r.pr !== undefined ? { pr: r.pr } : {}), at: r.at.toISOString(), ...(r.fact !== undefined ? { fact: r.fact } : {}), ...(r.stage !== undefined ? { stage: r.stage } : {}) },
  });
  return id;
}

/** A job's refused attempts since its last delivery and the owner's latest send-back of it, oldest first. */
export async function refusedAttempts(store: GraphStore, job: string): Promise<RefusedAttempt[]> {
  let reset = (await lastDelivered(store, job)) ?? "";
  for (const n of await store.listNodes({ graph: "exploration", kind: SEND_BACK_RECORD })) {
    const p = n.payload ?? {};
    if (p["jobId"] === job && str(p["at"]) && p["at"] > reset) reset = p["at"];
  }
  const out: RefusedAttempt[] = [];
  for (const n of await store.listNodes({ graph: "exploration", kind: REFUSED_ATTEMPT })) {
    const p = n.payload ?? {};
    if (p["jobId"] !== job || !str(p["at"]) || p["at"] <= reset) continue;
    let fact: AttemptFact | undefined;
    try {
      if (p["fact"] !== undefined) fact = checkFact(p["fact"]);
    } catch {
      fact = undefined; // a fact that is not one is ignored, never shown to a builder
    }
    out.push({ id: n.id, reason: String(p["reason"]), detail: String(p["detail"]), ...(str(p["pr"]) ? { pr: p["pr"] } : {}), at: p["at"], ...(fact !== undefined ? { fact } : {}), ...(p["stage"] === "tests" ? { stage: "tests" as const } : {}) });
  }
  return out.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
}

/** J-240: a job's tests that were refused since some were last accepted, oldest first. */
export async function refusedTests(store: GraphStore, job: string): Promise<RefusedAttempt[]> {
  const accepted = (await store.listNodes({ graph: "exploration", kind: DELIVERY })).filter((d) => d.payload?.["job"] === job).map((d) => String(d.payload!["mergedAt"] ?? "")).sort().at(-1) ?? "";
  return (await refusedAttempts(store, job)).filter((r) => r.stage === "tests" && r.at > accepted);
}

/**
 * What the owner last told a job's attempts: the reason of the latest send-back (J-214) or advice (J-216) since the job's last
 * delivery that followed a refused attempt. One from before any attempt was about the criteria, and the reviser had it.
 */
export async function attemptsReason(store: GraphStore, job: string): Promise<string | undefined> {
  const since = (await lastDelivered(store, job)) ?? "";
  const of = (await store.listNodes({ graph: "exploration" })).map((n) => ({ kind: n.kind, p: n.payload ?? {} }))
    .filter(({ p }) => p["jobId"] === job && str(p["at"]) && p["at"] > since).map(({ kind, p }) => ({ kind, at: String(p["at"]), reason: p["reason"] }));
  const refused = of.filter((n) => n.kind === REFUSED_ATTEMPT).map((n) => n.at);
  const last = of.filter((n) => n.kind === SEND_BACK_RECORD || n.kind === ADVICE_RECORD).sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0)).at(-1);
  return last !== undefined && str(last.reason) && refused.some((at) => at < last.at) ? last.reason : undefined;
}

/** Whether a job has used its re-queues. Once delivered, every attempt is one: its first pass is behind it. */
export async function isEscalated(store: GraphStore, job: string): Promise<boolean> {
  const limit = (await lastDelivered(store, job)) === undefined ? ATTEMPT_LIMIT : REQUEUE_LIMIT;
  return (await refusedAttempts(store, job)).length >= limit;
}

/** Each job that has used its re-queues, with its refused attempts, in job order. */
export async function escalatedJobs(store: GraphStore): Promise<{ job: string; refusals: RefusedAttempt[] }[]> {
  const out: { job: string; refusals: RefusedAttempt[] }[] = [];
  for (const j of await store.listNodes({ graph: "prd", kind: "job" })) {
    if (await isEscalated(store, j.id)) out.push({ job: j.id, refusals: await refusedAttempts(store, j.id) });
  }
  return out.sort((a, b) => a.job.localeCompare(b.job, "en", { numeric: true }));
}

/**
 * The job's latest refused attempt that has a fact, whether or not the owner sent the job back since (ADR-0036): the
 * brief decides from the fact's tests hash whether it still applies.
 */
export async function latestFact(store: GraphStore, job: string): Promise<AttemptFact | undefined> {
  return (await jobFacts(store, job)).at(-1);
}

/** Every refused attempt's fact at the job, oldest first, send-backs or not (ADR-0036, ADR-0037). */
export async function jobFacts(store: GraphStore, job: string): Promise<AttemptFact[]> {
  const found: { at: string; fact: AttemptFact }[] = [];
  for (const n of await store.listNodes({ graph: "exploration", kind: REFUSED_ATTEMPT })) {
    const p = n.payload ?? {};
    if (p["jobId"] !== job || !str(p["at"])) continue;
    try {
      found.push({ at: p["at"], fact: checkFact(p["fact"]) });
    } catch {
      continue;
    }
  }
  // A stable sort: attempts recorded at the same time keep the order they were recorded in.
  return found.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0)).map((f) => f.fact);
}
