// J-125 (ADR-0041): a test changes only under a rule the gate checks in code. This is the check, pure: given the files a
// tests pull request changes (with their content before and after), what the owner's approved PRDs name as changing,
// the jobs' proof, the type errors in test files, and flaky evidence, it says which rule allows each changed file, or
// why the change must wait for the owner. Adding a new test file needs no rule. The implementer never reaches here:
// the gate refuses any implementation patch that touches tests/ (ADR-0005).
import { testNames } from "../planning/locked-tests.ts";
import { stripCriterionTags, testCriteria } from "../planning/criteria.ts";

/** A file's text with every criterion tag taken out of its test names (J-133). */
function stripTags(source: string): string {
  const id = "(?:J-[0-9]{1,6}#[0-9]{1,3}|(?:PRD-[0-9]{3,6}|ER-[0-9]{3}|ADR-[0-9]{4})-C[0-9]{1,3})"; // J-135: either form
  return source.replace(new RegExp(`\\s*\\[${id}(?:\\s*,\\s*${id})*\\]`, "g"), "");
}

export type TestChangeRule = "new-file" | "named-by-outcome" | "replaced-criterion" | "own-unproven" | "broken-typecheck" | "flaky" | "criterion-tags" | "retired";

export interface ChangedFile { path: string; status: "added" | "modified" | "removed" | "renamed"; before?: string; after?: string }

export interface TestChangeFacts {
  /** The PRDs' text on main: a line "Owner: change locked test <path> …" names a file as changing (ADR-0040). */
  prds: readonly string[];
  /** The jobs the proof query says are proven. */
  proven: ReadonlySet<string>;
  /** Jobs with any passing evidence recorded. */
  everPassed: ReadonlySet<string>;
  /** Test files with a type error in the file itself (not a missing module), from the product's type check. */
  typeErrors: ReadonlySet<string>;
  /** Test files with a passing and a failing run of the same check at one commit. */
  flaky: ReadonlySet<string>;
  /** J-127: jobs with a criterion the owner confirmed as replaced by a later outcome (ADR-0042 point 4). */
  replacedJobs?: ReadonlySet<string>;
  /** J-133: the criteria the owner confirmed as replaced (ADR-0042 point 4: a test of only those is retired). */
  replacedCriteria?: ReadonlySet<string>;
  /** J-224: each test on main that names a criterion, with its file. */
  criterionTests?: readonly { path: string; criterion: string }[];
}

export type TestChangeDecision =
  | { ok: true; rules: { path: string; rule: TestChangeRule; evidence: string }[] }
  | { ok: false; detail: string };

const TEST_PATH = /^tests\/(J-[0-9]{1,6})\/[A-Za-z0-9._\/-]+$/;

/** The paths the owner's PRDs name as changing: each "Owner: change locked test <path>" line. */
export function namedTestChanges(prds: readonly string[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const prd of prds) {
    for (const line of prd.split("\n")) {
      const m = /Owner: change locked test (tests\/J-[0-9]{1,6}\/[A-Za-z0-9._\/-]+)/.exec(line);
      if (m && !out.has(m[1]!)) out.set(m[1]!, line.replace(/^\s*-\s*/, "").trim().slice(0, 300));
    }
  }
  return out;
}

export function checkTestChange(files: readonly ChangedFile[], facts: TestChangeFacts): TestChangeDecision {
  if (files.length === 0) return { ok: false, detail: "the pull request changes no file" };
  // J-224: a criterion with a test in a second file turns proof red, and then no job's code merges.
  const criteriaOf = (text: string | undefined) => new Set(testCriteria(text ?? "").flatMap((t) => t.criteria));
  for (const f of files) {
    const before = criteriaOf(f.before);
    for (const criterion of criteriaOf(f.after)) {
      if (before.has(criterion)) continue;
      const other = files.find((o) => o !== f && criteriaOf(o.after).has(criterion))?.path
        ?? facts.criterionTests?.find((t) => t.criterion === criterion && !files.some((o) => o.path === t.path))?.path;
      if (other !== undefined) return { ok: false, detail: `${f.path} would give ${criterion} a second test, beside the one in ${other}; a criterion has one test` };
    }
  }
  const named = namedTestChanges(facts.prds);
  const rules: { path: string; rule: TestChangeRule; evidence: string }[] = [];
  for (const f of files) {
    const m = TEST_PATH.exec(f.path);
    if (!m) return { ok: false, detail: `${f.path} is not a test file; a tests pull request changes only tests/` };
    if (f.status === "removed") {
      // J-133 (ADR-0042 point 4): a file whose every test names only replaced criteria is retired by rule.
      const tests = testCriteria(f.before ?? "");
      const replaced = facts.replacedCriteria ?? new Set<string>();
      if (tests.length > 0 && tests.every((t) => t.criteria.length > 0 && t.criteria.every((c) => replaced.has(c)))) {
        rules.push({ path: f.path, rule: "retired", evidence: `every test in it proves only replaced criteria (${[...new Set(tests.flatMap((t) => t.criteria))].join(", ")})` });
        continue;
      }
    }
    if (f.status === "removed" || f.status === "renamed") return { ok: false, detail: `${f.path} would be ${f.status}; only the owner removes a test` };
    if (f.status === "added") { rules.push({ path: f.path, rule: "new-file", evidence: "a new test file" }); continue; }
    // J-133: a test's criterion tags are not part of its name, so adding or changing them loses no test.
    const before = testNames(f.before ?? "").map(stripCriterionTags);
    const after = new Set(testNames(f.after ?? "").map(stripCriterionTags));
    const lost = before.filter((n) => !after.has(n));
    if (lost.length > 0) return { ok: false, detail: `${f.path} would lose the test "${lost[0]}"; only the owner removes a test` };
    if (/\.(skip|fixme|fail)\(/.test(f.after ?? "") && !/\.(skip|fixme|fail)\(/.test(f.before ?? "")) {
      return { ok: false, detail: `${f.path} would skip or expect a test to fail; only the owner does that` };
    }
    const job = m[1]!;
    if (stripTags(f.before ?? "") === stripTags(f.after ?? "")) { rules.push({ path: f.path, rule: "criterion-tags", evidence: "only the criteria its tests name changed" }); continue; }
    if (named.has(f.path)) rules.push({ path: f.path, rule: "named-by-outcome", evidence: named.get(f.path)! });
    else if (facts.replacedJobs?.has(job)) rules.push({ path: f.path, rule: "replaced-criterion", evidence: `a criterion of ${job} was replaced by a later outcome, with the owner's yes` });
    else if (!facts.proven.has(job) && !facts.everPassed.has(job)) rules.push({ path: f.path, rule: "own-unproven", evidence: `${job} is not proven and has no passing evidence` });
    else if (facts.typeErrors.has(f.path)) rules.push({ path: f.path, rule: "broken-typecheck", evidence: `${f.path} fails the type check by an error in itself` });
    else if (facts.flaky.has(f.path)) rules.push({ path: f.path, rule: "flaky", evidence: `${f.path} passed and failed at one commit` });
    else return { ok: false, detail: `no rule allows changing ${f.path}: no approved PRD names it, ${job} has proof, and it is neither broken nor flaky; it waits for the owner` };
  }
  return { ok: true, rules };
}
