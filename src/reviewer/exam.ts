// J-242 (V7, ADR-0029, ADR-0057): the reviewer's exam. Plans of a real product, each at a commit, with the faults a person found
// in it. A review of each is graded by code: which faults it found, which it missed, and what else it raised. A changed
// instruction or model is kept because it finds more, not because it reads better. Tests: tests/J-242.
import type { Challenge } from "./reviewer.ts";

/** says: patterns of which one must match a challenge's text to one of the jobs. */
export interface Fault { id: string; what: string; jobs: string[]; says: string[] }
export interface ExamCase { name: string; repository: string; commit: string; outcome: string; faults: Fault[] }
export interface ExamResult { name: string; found: string[]; missed: Fault[]; /** Challenges that name no known fault: to be read, not all of them wrong. */ others: Challenge[] }

const about = (f: Fault, c: Challenge): boolean =>
  f.jobs.includes(c.job) && f.says.some((s) => new RegExp(s, "i").test(`${c.job}#${c.criterion ?? ""}: ${c.missing} || ${c.why}`));

export function grade(exam: Pick<ExamCase, "name" | "faults">, challenges: readonly Challenge[]): ExamResult {
  const found = exam.faults.filter((f) => challenges.some((c) => about(f, c)));
  return { name: exam.name, found: found.map((f) => f.id), missed: exam.faults.filter((f) => !found.includes(f)), others: challenges.filter((c) => !exam.faults.some((f) => about(f, c))) };
}

/** The exam's cases, or why they cannot be used: a pattern that does not compile would pass as a fault never found. */
export function readCases(text: string): ExamCase[] {
  const cases = JSON.parse(text) as ExamCase[];
  if (!Array.isArray(cases) || cases.length === 0) throw new Error("the exam has no cases");
  for (const c of cases) {
    if (!/^[0-9a-f]{40}$/.test(c.commit)) throw new Error(`${c.name} must name a whole commit`);
    if (new Set(c.faults.map((f) => f.id)).size !== c.faults.length) throw new Error(`${c.name} names a fault twice`);
    for (const f of c.faults) {
      if (f.jobs.length === 0 || f.says.length === 0) throw new Error(`${c.name}'s ${f.id} names no job or no words`);
      for (const s of f.says) new RegExp(s, "i");
    }
  }
  return cases;
}

export function examReport(results: readonly (ExamResult & { costUsd: number })[]): string[] {
  return results.flatMap((r) => [
    `${r.name}: found ${r.found.length} of ${r.found.length + r.missed.length} known fault(s), raised ${r.others.length} other(s), $${r.costUsd.toFixed(2)}`,
    ...r.missed.map((f) => `  missed ${f.id}: ${f.what}`),
    ...r.others.map((c) => `  other: ${c.job}: ${c.missing}`),
  ]);
}
