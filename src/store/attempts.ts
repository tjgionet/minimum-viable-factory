// J-115 (ADR-0033; kit E9, interim control): refused implementation attempts in a product's records. The gate records
// each implementation it refuses for the agent's own work (src/gate/attempt-records.ts). A job with ATTEMPT_LIMIT
// refusals since the owner last sent it back is escalated: the frontier no longer picks it, and the owner's list (the
// status page) shows it with its refusals. The owner's send-back (src/reviewer/rounds.ts sendBack) resets the count;
// a test fix or a dismissal of the escalation is recorded as a send-back whose reason says so.
// Tests: tests/J-115.
import { randomUUID } from "node:crypto";
import type { GraphStore } from "./graph-store.ts";
import { checkFact, type AttemptFact } from "../gate/attempt-fact.ts";

export const REFUSED_ATTEMPT = "refused-attempt";
/** The gate's refusals of the agent's own work. A main that moved, or a check still running, is not an attempt. */
export const COUNTED_REFUSALS: readonly string[] = ["check_failed", "bad_patch"];
/** After this many refused attempts, a job is escalated (the kit's interim control: three). */
export const ATTEMPT_LIMIT = 3;
// The owner's send-back record (src/reviewer/rounds.ts SEND_BACK_RECORD), named here so the store does not import the reviewer.
const SEND_BACK_RECORD = "send-back";

/** fact: what the attempt learned, from CI's own report (J-117, ADR-0035), when the gate could gather it. */
export interface RefusedAttempt { id: string; reason: string; detail: string; pr?: string; at: string; fact?: AttemptFact }

const str = (v: unknown): v is string => typeof v === "string" && v !== "";

/** Records one refused attempt. Throws, writing nothing, for a job not in the graph or a reason not counted. */
export async function recordRefusedAttempt(store: GraphStore, r: { job: string; reason: string; detail: string; pr?: string; at: Date; fact?: AttemptFact }): Promise<string> {
  const job = await store.getNode(r.job);
  if (job?.graph !== "prd" || job.kind !== "job") throw new Error(`${r.job} is not a job in the product's graph`);
  if (!COUNTED_REFUSALS.includes(r.reason)) throw new Error(`${r.reason} is not a refusal of the agent's work (${COUNTED_REFUSALS.join(", ")})`);
  if (r.fact !== undefined) checkFact(r.fact);
  const id = randomUUID();
  await store.addNode({
    id, graph: "exploration", kind: REFUSED_ATTEMPT, title: `refused attempt at ${r.job}`.slice(0, 200),
    payload: { jobId: r.job, reason: r.reason, detail: r.detail, ...(r.pr !== undefined ? { pr: r.pr } : {}), at: r.at.toISOString(), ...(r.fact !== undefined ? { fact: r.fact } : {}) },
  });
  return id;
}

/** A job's refused attempts since the owner's latest send-back of it, oldest first. */
export async function refusedAttempts(store: GraphStore, job: string): Promise<RefusedAttempt[]> {
  const nodes = await store.listNodes({ graph: "exploration" });
  let reset = "";
  for (const n of nodes) {
    const p = n.payload ?? {};
    if (n.kind === SEND_BACK_RECORD && p["jobId"] === job && str(p["at"]) && p["at"] > reset) reset = p["at"];
  }
  const out: RefusedAttempt[] = [];
  for (const n of nodes) {
    const p = n.payload ?? {};
    if (n.kind !== REFUSED_ATTEMPT || p["jobId"] !== job || !str(p["at"]) || p["at"] <= reset) continue;
    let fact: AttemptFact | undefined;
    try {
      if (p["fact"] !== undefined) fact = checkFact(p["fact"]);
    } catch {
      fact = undefined; // a fact that is not one is ignored, never shown to a builder
    }
    out.push({ id: n.id, reason: String(p["reason"]), detail: String(p["detail"]), ...(str(p["pr"]) ? { pr: p["pr"] } : {}), at: p["at"], ...(fact !== undefined ? { fact } : {}) });
  }
  return out.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
}

/** Whether a job has ATTEMPT_LIMIT or more refused attempts since its last send-back. */
export async function isEscalated(store: GraphStore, job: string): Promise<boolean> {
  return (await refusedAttempts(store, job)).length >= ATTEMPT_LIMIT;
}

/** Each job with ATTEMPT_LIMIT or more refused attempts since its last send-back, in job order. */
export async function escalatedJobs(store: GraphStore): Promise<{ job: string; refusals: RefusedAttempt[] }[]> {
  const out: { job: string; refusals: RefusedAttempt[] }[] = [];
  for (const j of await store.listNodes({ graph: "prd", kind: "job" })) {
    const refusals = await refusedAttempts(store, j.id);
    if (refusals.length >= ATTEMPT_LIMIT) out.push({ job: j.id, refusals });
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
