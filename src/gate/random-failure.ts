// J-251: what the gate makes of a job's code whose checks failed only in other jobs' tests, and of a job's own tests that ran again and
// again on its code. Pure: src/gate/job-apply-cli.ts asks, and src/measure/repeat.ts ran them. A test nobody saw both pass and fail
// does not fail at random, so what is not known refuses the code as before. Tests: tests/J-251.
import { isName, sameTest, type Repeated, type TestName } from "../measure/repeat.ts";
import { FACT_CAPS, type AttemptFact } from "./attempt-fact.ts";

const random = (r: Repeated | undefined): r is Repeated => r !== undefined && r.passed > 0 && r.failed > 0;

/** The tests that refused the code, if all are other jobs' and all are known; none otherwise. */
export function othersTests(fact: AttemptFact | undefined, job: string): TestName[] {
  if (fact === undefined || fact.typecheck !== undefined || (fact.unreadable?.length ?? 0) > 0) return [];
  // A fact holds only so many: with that many, there may be more, and that is no random failure.
  if (fact.tests.length >= FACT_CAPS.tests) return [];
  const failed = [...fact.tests.map(({ file, title, project }) => ({ file, title, project })), ...fact.unitFiles.map((file) => ({ file, title: "", project: "" }))];
  return failed.every((t) => isName(t) && !t.file.startsWith(`tests/${job}/`)) ? failed : [];
}

/** The tests that main shows to fail at random, if that is every one that refused the code. */
export function atRandomOnMain(refusedBy: readonly TestName[], onMain: readonly Repeated[] | undefined): Repeated[] | undefined {
  const seen = refusedBy.map((t) => onMain?.find((r) => sameTest(r, t)));
  return seen.length > 0 && seen.every(random) ? seen : undefined;
}

/** The job's own tests that both passed and failed on its code. */
export const ownAtRandom = (job: string, own: readonly Repeated[] | undefined): Repeated[] => (own ?? []).filter((r) => r.file.startsWith(`tests/${job}/`) && random(r));

export const inWords = (r: Repeated) => `${r.file}${r.title === "" ? "" : `: "${r.title}"`} passed ${r.passed} times and failed ${r.failed}`;
