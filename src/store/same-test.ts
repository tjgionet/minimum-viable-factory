// J-253 (ADR-0056, ADR-0050): two tries of a job, one after the other, that failed the same test. That points at the test more than at
// the tries, so the operator looks then, once for each test. Only its finding that the test is wrong, with the lines that show it,
// holds the job, until the owner answers. Computed from the records. Tests: tests/J-253.
import { createHash } from "node:crypto";
import { refusedAttempts, type RefusedAttempt } from "./attempts.ts";
import type { AttemptFact } from "../gate/attempt-fact.ts";
import type { GraphStore } from "./graph-store.ts";
import { operatorReports } from "./operator-reports.ts";

export interface SameTest {
  job: string;
  test: { file: string; title: string };
  /** 32 hex digits: the same for the same test of the same job while the job's own tests stay as they are. */
  cause: string;
  /** The two tries. */
  tries: [RefusedAttempt, RefusedAttempt];
}

/** A unit test's report names only its file. */
const failed = (f: AttemptFact) => [...f.tests.map(({ file, title }) => ({ file, title })), ...f.unitFiles.map((file) => ({ file, title: "a test in this file" }))];
/** Each test that two tries in a row failed, since the job's last delivery or send-back, oldest first. Tests that failed together are one. */
export async function sameTests(store: GraphStore, job: string): Promise<SameTest[]> {
  const tries = (await refusedAttempts(store, job)).filter((r) => r.stage !== "tests");
  const out: SameTest[] = [], seen = new Set<string>();
  const key = (t: { file: string; title: string }) => JSON.stringify([t.file, t.title]);
  for (const [i, second] of tries.entries()) {
    const first = tries[i - 1], a = first?.fact, b = second.fact;
    if (a === undefined || b === undefined || a.testsSha256 !== b.testsSha256) continue;
    const before = new Set(failed(a).map(key)), both = failed(b).filter((t) => before.has(key(t)));
    const known = both.some((t) => seen.has(key(t)));
    for (const t of both) seen.add(key(t));
    if (both.length === 0 || known) continue;
    const { file, title } = both[0]!;
    const cause = createHash("sha256").update(JSON.stringify(["same-test", job, b.testsSha256 ?? "", file, title])).digest("hex").slice(0, 32);
    out.push({ job, test: { file, title }, cause, tries: [first!, second] });
  }
  return out;
}

/** The test that holds the job: the operator read it after those two tries, and said with its lines that it is wrong. */
export async function heldByTest(store: GraphStore, job: string): Promise<SameTest | undefined> {
  const same = await sameTests(store, job);
  if (same.length === 0) return undefined;
  const reports = await operatorReports(store);
  // A report from before those tries is one the owner has answered.
  return same.find((s) => reports.some((r) => r.cause === s.cause && r.at > s.tries[1].at && r.found?.place === "tests" && (r.found.lines ?? "") !== ""));
}
