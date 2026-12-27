// J-179 (ADR-0049 points 2 and 3): the jobs that wait for the owner, each with what it waits on. The console lists them, and
// the gate looks again before it sends one back: `id` changes when anything a decision rests on does. Tests: tests/J-179.
import { createHash } from "node:crypto";
import type { GraphStore } from "../store/graph-store.ts";
import { isEscalated, refusedAttempts } from "../store/attempts.ts";
import { countRounds, reviewHolds } from "./rounds.ts";

export interface WaitingJob {
  job: string;
  /** used-its-attempts: refused as often as it may be (ADR-0050). open-challenges: its review rounds are used (ADR-0025). */
  why: "used-its-attempts" | "open-challenges";
  evidence: { text: string; url?: string }[];
  id: string;
}

/** tested: whether a job's tests are on the product's main; asked only of a job whose challenges would wait otherwise. */
export async function waitingJobs(store: GraphStore, jobs: readonly string[], tested: (job: string) => Promise<boolean>): Promise<WaitingJob[]> {
  const rounds = await countRounds(store, jobs);
  const { waiting } = await reviewHolds(store, jobs, new Set());
  const out: WaitingJob[] = [];
  for (const job of jobs) {
    const add = (why: WaitingJob["why"], ids: string[], evidence: WaitingJob["evidence"]) =>
      out.push({ job, why, evidence, id: createHash("sha256").update(JSON.stringify([job, why, rounds.get(job)!.sentBack, ...[...ids].sort()])).digest("hex").slice(0, 32) });
    if (await isEscalated(store, job)) {
      const refused = await refusedAttempts(store, job);
      add("used-its-attempts", refused.map((r) => r.id), refused.map((r) => ({ text: `${r.at.slice(0, 10)}, ${r.reason}: ${r.detail}`, ...(r.pr === undefined ? {} : { url: r.pr }) })));
      continue;
    }
    const open = waiting.filter((w) => w.job === job);
    if (open.length > 0 && !(await tested(job))) add("open-challenges", open.map((w) => w.id), open.map((w) => ({ text: `Challenge: ${w.missing}` })));
  }
  return out;
}
