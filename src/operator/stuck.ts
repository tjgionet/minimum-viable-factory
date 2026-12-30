// J-242 (ADR-0056 point 1): the work of a project that is stuck: what waits for the owner because agents could not go on. Computed by
// code from the records. Each has one cause: it stays the same until something it rests on changes, so the operator looks at it
// once. A budget that is used up, and a project the owner stopped, are not stuck: their cause is known. Tests: tests/J-242.
import { createHash } from "node:crypto";
import type { GraphStore, RunRecord } from "../store/graph-store.ts";
import { runRole } from "../store/run-id.ts";
import { PRODUCT_CHECKS } from "../build-job/product-store.ts";
import { frontierJobs } from "../coordinator/frontier.ts";
import { mainBlocked } from "../coordinator/blocked.ts";
import { ROLES, stalledSteps } from "../coordinator/stalled.ts";
import { tried, waitingJobs, type WaitingJob } from "../reviewer/waiting.ts";
import { sameTests } from "../store/same-test.ts";

export interface Stuck {
  /** 32 hex digits: one cause. */
  cause: string;
  title: string;
  jobs: string[];
  /** What the records say of it. */
  facts: string[];
  /** The agents that would run again if the owner says to go on. */
  roles: readonly string[];
  /** J-253: the test that two tries in a row failed. Whether it is wrong is the first question. */
  test?: { file: string; title: string };
}

const causeOf = (...rests: unknown[]) => createHash("sha256").update(JSON.stringify(rests)).digest("hex").slice(0, 32);
/** A step that stalled is one cause until it leaves something, however often it is started again by hand. */
export const stalledCause = (s: { step: string; runs: readonly string[] }) => causeOf("stalled", s.step, s.runs[0]);
export const blockedCause = (b: { job?: string; why: string }) => causeOf("blocked", b.job ?? b.why);

const SAYS: Readonly<Record<WaitingJob["why"], string>> = {
  "used-its-attempts": "was refused as often as it may be", "open-challenges": "has challenges its review rounds did not settle", "test-in-question": "has a test that may be wrong",
};

export async function stuckWork(o: { store: GraphStore; tested(job: string): Promise<boolean>; now: Date }): Promise<Stuck[]> {
  const jobs = (await o.store.listNodes({ graph: "prd", kind: "job" })).filter((j) => j.payload?.["history"] !== true);
  const waiting = await waitingJobs(o.store, jobs.map((j) => j.id), o.tested);
  const out: Stuck[] = waiting.map((w) => ({
    cause: w.id, jobs: [w.job], facts: w.evidence.map((e) => `${e.text}${e.url === undefined ? "" : ` (${e.url})`}`),
    title: `${w.job} ${SAYS[w.why]}: ${jobs.find((j) => j.id === w.job)!.title}`, roles: w.why === "open-challenges" ? [...ROLES.revise, ...ROLES.review] : ROLES.build,
  }));
  // J-253: a job still being tried, once two tries failed the same test. What waits for the owner is told above.
  const free = await frontierJobs(o.store, PRODUCT_CHECKS, o.now);
  for (const j of jobs.filter((x) => free.includes(x.id))) {
    for (const s of await sameTests(o.store, j.id)) {
      out.push({ cause: s.cause, jobs: [j.id], title: `${j.id} failed the same test twice in a row: ${j.title}`, facts: tried(s).map((e) => `${e.text}${e.url === undefined ? "" : ` (${e.url})`}`), roles: ROLES.build, test: s.test });
    }
  }
  for (const s of await stalledSteps(o.store)) out.push({ cause: stalledCause(s), jobs: [], title: `The step ${s.step} ran ${s.runs.length} times and recorded nothing`, facts: s.runs.map((r) => `A run that recorded nothing: ${r}`), roles: ROLES[s.step] });
  const blocked = await mainBlocked(o, free);
  if (blocked !== undefined && !waiting.some((w) => w.job === blocked.job)) out.push({ cause: blockedCause(blocked), jobs: blocked.job === undefined ? [] : [blocked.job], title: "Nothing more can be built", facts: [blocked.why], roles: ROLES.build });
  return out;
}

/** What going on is likely to cost, by code from what the same agents' last runs cost: one run of each. Undefined if none ran. */
export function costOfGoingOn(runs: readonly RunRecord[], roles: readonly string[]): number | undefined {
  let sum: number | undefined;
  for (const role of roles) {
    const of = runs.filter((r) => runRole(r.runId) === role && r.usage.costUsd > 0).sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime()).slice(0, 10);
    if (of.length > 0) sum = (sum ?? 0) + of.reduce((n, r) => n + r.usage.costUsd, 0) / of.length;
  }
  return sum;
}
