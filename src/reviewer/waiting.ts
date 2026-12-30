// J-179 (ADR-0049 points 2 and 3): the jobs that wait for the owner, each with what it waits on. The console lists them, and
// the gate looks again before it sends one back: `id` changes when anything a decision rests on does. Tests: tests/J-179.
import { createHash } from "node:crypto";
import type { GraphStore } from "../store/graph-store.ts";
import { ADVICE_RECORD, isEscalated, refusedAttempts } from "../store/attempts.ts";
import { heldByTest, type SameTest } from "../store/same-test.ts";
import { countRounds, reviewHolds } from "./rounds.ts";
import { criterionColours } from "../planning/gaps.ts";
import { FOR_OWNER_RECORD } from "../product-owner/settle.ts";

export interface WaitingJob {
  job: string;
  /** used-its-attempts: refused as often as it may be (ADR-0050). open-challenges: its review rounds are used (ADR-0025). */
  /** test-in-question: the operator found its test wrong (J-253). */
  why: "used-its-attempts" | "open-challenges" | "test-in-question";
  evidence: { text: string; url?: string; /** The Reviewer, a model, wrote it (J-229). */ by?: "ai" }[];
  id: string;
}

/** The two tries that failed one test, in words. */
export const tried = (s: SameTest): WaitingJob["evidence"] => s.tries.map((r) => ({ text: `${r.at.slice(0, 10)}, failed ${s.test.file}: ${s.test.title}`, ...(r.pr === undefined ? {} : { url: r.pr }) }));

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
    const held = await heldByTest(store, job);
    if (held !== undefined) {
      // Its ID is the cause the operator's finding is of.
      out.push({ job, why: "test-in-question", id: held.cause, evidence: tried(held) });
      continue;
    }
    const open = waiting.filter((w) => w.job === job);
    if (open.length > 0 && !(await tested(job))) add("open-challenges", open.map((w) => w.id), open.map((w) => ({ text: `Challenge: ${w.missing}`, by: "ai" as const })));
  }
  return out;
}

/** J-196: one thing the owner can say something about, on one job. */
export interface Finding {
  job: string;
  /** challenge: the Reviewer's, holding the job. attempts: the job used its tries. advice: it was refused and has tries left, so nothing waits for the owner. */
  kind: "challenge" | "attempts" | "advice";
  /** Changes when anything an answer to it rests on does, so an answer given to it once is never applied twice. */
  id: string;
  text: string;
  url?: string;
  /** What the owner may send as it is. Made by code from the finding. */
  suggested: string;
  /** The challenge's own ID, to dismiss it. */
  challenge?: string;
}
export interface FindingAnswer { job: string; finding: string; answer: "answer" | "dismiss"; reason: string }

export const MAX_ANSWER = 1000;
const suggestion = (before: string, about: string) => {
  const s = `${before} ${about.replace(/[\u0000-\u001f\u007f]+/g, " ").trim()}`;
  return s.length > MAX_ANSWER ? `${s.slice(0, MAX_ANSWER - 1)}…` : s;
};

/** J-196: every finding of the given jobs that the owner can answer: those that wait first, job by job. */
export async function openFindings(store: GraphStore, jobs: readonly string[], tested: (job: string) => Promise<boolean>): Promise<Finding[]> {
  const waits = await waitingJobs(store, jobs, tested);
  const challenges = (await reviewHolds(store, jobs, new Set())).waiting;
  const rounds = await countRounds(store, jobs);
  const advised = await store.listNodes({ graph: "exploration", kind: ADVICE_RECORD });
  const lefts = await store.listNodes({ graph: "exploration", kind: FOR_OWNER_RECORD });
  const id = (...rests: unknown[]) => createHash("sha256").update(JSON.stringify(["finding", ...rests])).digest("hex").slice(0, 32);
  const out: Finding[] = [], advice: Finding[] = [];
  // J-254: a job whose every current rule is proven has no next try to advise.
  const colours = await criterionColours(store);
  const finished = async (job: string) => {
    const pursued = await store.listEdges({ kind: "pursues", src: job });
    return pursued.length > 0 && pursued.every((e) => (colours.get(e.dst) ?? "green") === "green");
  };
  for (const job of jobs) {
    const w = waits.find((x) => x.job === job);
    if (w?.why === "open-challenges") {
      for (const c of challenges.filter((x) => x.job === job)) {
        const why = (await store.getNode(c.id))?.payload?.["why"];
        const left = lefts.find((n) => n.payload?.["challengeId"] === c.id)?.payload?.["reason"];
        out.push({ job, kind: "challenge", id: id(job, c.id, rounds.get(job)!.sentBack), challenge: c.id, text: `${c.missing}${typeof why === "string" ? ` Why it matters: ${why}` : ""}${typeof left === "string" ? ` What is yours to decide: ${left}` : ""}`, suggested: suggestion("Change the criteria to settle this:", c.missing) });
      }
      continue;
    }
    const refused = await refusedAttempts(store, job), last = refused.at(-1);
    if (last === undefined || (w === undefined && await finished(job))) continue;
    const given = advised.filter((n) => n.payload?.["jobId"] === job).length;
    (w === undefined ? advice : out).push({
      job, kind: w === undefined ? "advice" : "attempts", id: w === undefined ? id(job, refused.map((r) => r.id), given) : id(job, w.id),
      text: `Refused ${refused.length} time${refused.length === 1 ? "" : "s"}. The last one, on ${last.at.slice(0, 10)}, ${last.reason}: ${last.detail}`, ...(last.pr === undefined ? {} : { url: last.pr }),
      suggested: suggestion("Fix this first:", last.detail),
    });
  }
  return [...out, ...advice];
}

/** Why an answer is not taken. changed: the finding is not there any more, or not as it was. unanswered: another finding of its job has no answer. */
export type LeftOut = { finding: string; job: string; why: "changed" | "unanswered" };

/**
 * J-196: which answers hold for the findings as they are now. A job goes back only when each of its findings has an answer or is
 * dismissed, so nothing goes back unsaid; a dismissal stands by itself.
 */
export function settle(findings: readonly Finding[], answers: readonly FindingAnswer[]): { take: { finding: Finding; answer: FindingAnswer }[]; left: LeftOut[] } {
  const left: LeftOut[] = [];
  const found = answers.flatMap((answer) => {
    const finding = findings.find((f) => f.id === answer.finding && f.job === answer.job);
    if (finding !== undefined && (answer.answer === "answer" || finding.kind === "challenge")) return [{ finding, answer }];
    left.push({ finding: answer.finding, job: answer.job, why: "changed" });
    return [];
  });
  const take = found.filter(({ finding, answer }) => {
    if (answer.answer === "dismiss" || findings.every((f) => f.job !== finding.job || found.some((x) => x.finding === f))) return true;
    left.push({ finding: finding.id, job: finding.job, why: "unanswered" });
    return false;
  });
  return { take, left };
}
