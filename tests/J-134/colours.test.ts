// J-134 (ADR-0042 points 1 and 5): a criterion is green only when every test naming it is green; outcome lines are
// graded by their criteria; a failure turns only its own criteria red.
// Why: under J-133 a criterion counted as green once any passing file named it, even with another naming file red,
// and one red test turned every criterion of its file red (owner, 2026-12-24: "a criterion would only be green if
// the set of tests that cover it are all green").
//   src/gate/main-reports.ts
//     browserTestResults(json) -> Map<file, Map<test title, passed>> from Playwright's JSON report (nested suites too).
//     mainEvidence({ ..., tests, test: { ..., browserTests } }): tests is each file's named tests with the criteria
//       they name (planning/criteria testCriteria); each integration record gets tests: { name, criteria, passed }[]
//       for the tests that name a criterion. passed: true when the check passed; otherwise the test's own result from
//       browserTests, and the file's result where there is none (unit files, unreadable reports).
//   src/planning/gaps.ts
//     criterionColours(store) -> Map<live criterion, "green" | "red" | "untested">: over the proving test files'
//       latest integration records, the tests naming it (per-test results where recorded, else the file's result
//       for a file whose criteria name it): none -> untested; all passed -> green; any failed -> red.
//     lineColours(store) -> Map<outcome line, "green" | "red" | "replaced" | "no-criterion">: green when it has a live
//       criterion and all its live criteria are green; replaced when every criterion serving it was replaced.
//     criteriaWithoutPassingTests(store): the live criteria that are not green.
//   src/proof/proven.ts  the per-criterion rule of J-133 asks for green, as criterionColours computes it.
// No network calls. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { browserTestResults, mainEvidence } from "../../src/gate/main-reports.ts";
import { criterionColours, criteriaWithoutPassingTests, lineColours } from "../../src/planning/gaps.ts";
import { SUPERSEDES } from "../../src/planning/criteria.ts";
import { outcomeLines, parseProductJobs, PRODUCT_CHECKS, productStore } from "../../src/build-job/product-jobs.ts";
import { provenJobIds } from "../../src/proof/proven.ts";
import type { Evidence } from "../../src/store/graph-store.ts";

const PRD = `# PRD-009: v9

## Done when
- The board fits
- Nothing overflows
- Everything else still works

## Jobs

### J-40 Fit
Requires: none. Anchors: \`src/\`.

- Board fits before play [subject: board fits on screen; serves 1]
- Board fits during play [subject: board fits on screen; serves 1]
- No sideways overflow [subject: panels fit on screen; serves 2]
`;
const GRAPH = `# Graph

## Outcomes

| ID | Outcome | Factory outcome |
|---|---|---|
| [PRD-009](prd/PRD-009-v9.md) | v9 | outcomes/v9.md |

## Jobs

| Job | Title | Requires | Anchors | Status |
|---|---|---|---|---|
| J-40 | Fit |  | \`src/\` | open |
`;
const read = (p: string) => (p === "prd/PRD-009-v9.md" ? PRD : undefined);
const NOW = new Date(Date.UTC(2026, 11, 24, 23));
const A = "tests/J-40/a.spec.ts", B = "tests/J-40/b.spec.ts";
type T = { name: string; criteria: string[]; passed: boolean };

async function store(files: { file: string; passed: boolean; criteria?: string[]; tests?: T[] }[], replaced: [string, string][] = []) {
  const s = await productStore(parseProductJobs(GRAPH, read), undefined, { lines: outcomeLines(GRAPH, read) });
  for (const f of files) {
    await s.addNode({ id: f.file, graph: "exploration", kind: "test", title: f.file, payload: { job: "J-40" } });
    await s.addEdge({ src: f.file, dst: "J-40", kind: "proves" });
    const ev: Evidence = { testNode: f.file, checkType: "integration", passed: f.passed, runAt: new Date(0), commit: "a".repeat(40), runLink: "https://x/1",
      ...(f.criteria ? { criteria: f.criteria } : {}), ...(f.tests ? { tests: f.tests } : {}) };
    await s.recordEvidence(ev);
    await s.recordEvidence({ testNode: f.file, checkType: "type_check", passed: true, runAt: new Date(0), commit: "a".repeat(40), runLink: "https://x/2" });
  }
  for (const [by, old] of replaced) await s.addEdge({ src: by, dst: old, kind: SUPERSEDES });
  return s;
}

test("Playwright's report is read per test, in nested suites too", () => {
  const json = JSON.stringify({ suites: [{ file: "J-40/a.spec.ts", specs: [{ title: "fits [J-40#1]", tests: [{ status: "expected" }] }],
    suites: [{ specs: [{ title: "overflow [J-40#3]", file: "J-40/a.spec.ts", tests: [{ status: "expected" }, { status: "unexpected" }] }] }] }] });
  const r = browserTestResults(json);
  assert.equal(r.get("tests/J-40/a.spec.ts")?.get("fits [J-40#1]"), true);
  assert.equal(r.get("tests/J-40/a.spec.ts")?.get("overflow [J-40#3]"), false, "any project failing fails the test");
  assert.equal(browserTestResults("not json").size, 0);
});

test("main's evidence records each named test's own result", () => {
  const tests = new Map([[A, [{ name: "fits [J-40#1]", criteria: ["J-40#1"] }, { name: "overflow [J-40#3]", criteria: ["J-40#3"] }, { name: "screenshot", criteria: [] }]]]);
  const base = { jobs: [{ id: "J-40", anchors: ["src/"] }], testFiles: [A], commit: "b".repeat(40), tests, criteria: new Map([[A, ["J-40#1", "J-40#3"]]]) };
  const passing = mainEvidence({ ...base, test: { passed: true, link: "l", at: new Date(0) } });
  assert.deepEqual(passing.find((e) => e.checkType === "integration")!.tests, [
    { name: "fits [J-40#1]", criteria: ["J-40#1"], passed: true }, { name: "overflow [J-40#3]", criteria: ["J-40#3"], passed: true }]);

  const browserTests = new Map([[A, new Map([["fits [J-40#1]", true], ["overflow [J-40#3]", false], ["screenshot", true]])]]);
  const failing = mainEvidence({ ...base, test: { passed: false, link: "l", at: new Date(0), browser: new Map([[A, false]]), browserTests } });
  const ev = failing.find((e) => e.checkType === "integration")!;
  assert.equal(ev.passed, false);
  assert.deepEqual(ev.tests!.map((t) => [t.name, t.passed]), [["fits [J-40#1]", true], ["overflow [J-40#3]", false]]);

  const unread = mainEvidence({ ...base, test: { passed: false, link: "l", at: new Date(0) } });
  assert.ok(unread.find((e) => e.checkType === "integration")!.tests!.every((t) => t.passed === false), "no per-test report: the file's result");
});

test("a criterion is green only when every test naming it is green, and a failure turns only its own criteria red", async () => {
  const t = (name: string, criteria: string[], passed: boolean): T => ({ name, criteria, passed });
  const green = await store([{ file: A, passed: true, criteria: ["J-40#1", "J-40#2", "J-40#3"], tests: [t("a", ["J-40#1", "J-40#2"], true), t("b", ["J-40#3"], true)] }]);
  assert.deepEqual([...(await criterionColours(green))], [["J-40#1", "green"], ["J-40#2", "green"], ["J-40#3", "green"]]);
  assert.deepEqual([...(await lineColours(green))], [["PRD-009#1", "green"], ["PRD-009#2", "green"], ["PRD-009#3", "no-criterion"]]);
  assert.ok((await provenJobIds(green, PRODUCT_CHECKS, NOW)).includes("J-40"));

  // One red test in the file: only the criterion it names is red; the file, and so the job, is red too.
  const oneRed = await store([{ file: A, passed: false, criteria: ["J-40#1", "J-40#2", "J-40#3"], tests: [t("a", ["J-40#1", "J-40#2"], true), t("b", ["J-40#3"], false)] }]);
  assert.deepEqual([...(await criterionColours(oneRed))], [["J-40#1", "green"], ["J-40#2", "green"], ["J-40#3", "red"]]);
  assert.deepEqual([...(await lineColours(oneRed))].slice(0, 2), [["PRD-009#1", "green"], ["PRD-009#2", "red"]]);
  assert.ok(!(await provenJobIds(oneRed, PRODUCT_CHECKS, NOW)).includes("J-40"));

  // Two files name J-40#1; one is red: J-40#1 is red, though a passing file names it too.
  const split = await store([
    { file: A, passed: true, criteria: ["J-40#1", "J-40#2", "J-40#3"], tests: [t("a", ["J-40#1", "J-40#2", "J-40#3"], true)] },
    { file: B, passed: false, criteria: ["J-40#1"], tests: [t("b", ["J-40#1"], false)] },
  ]);
  assert.equal((await criterionColours(split)).get("J-40#1"), "red");
  assert.deepEqual(await criteriaWithoutPassingTests(split), ["J-40#1"]);

  // A file recorded with criteria but no per-test results: its own result counts for each criterion it names.
  const fileLevel = await store([{ file: A, passed: true, criteria: ["J-40#1", "J-40#2"] }, { file: B, passed: false, criteria: ["J-40#3"] }]);
  assert.deepEqual([...(await criterionColours(fileLevel))], [["J-40#1", "green"], ["J-40#2", "green"], ["J-40#3", "red"]]);
});

test("untested criteria, replaced ones, and lines answered by a later outcome", async () => {
  const s = await store([{ file: A, passed: true, criteria: ["J-40#1"], tests: [{ name: "a", criteria: ["J-40#1"], passed: true }] }], [["J-40#1", "J-40#2"]]);
  const c = await criterionColours(s);
  assert.equal(c.get("J-40#2"), undefined, "a replaced criterion is not graded");
  assert.equal(c.get("J-40#3"), "untested");
  const lines = await lineColours(s);
  assert.equal(lines.get("PRD-009#1"), "green", "its live criterion is green; the replaced one does not count");
  assert.equal(lines.get("PRD-009#2"), "red", "a line with an untested criterion is not green");

  const all = await store([], [["J-40#1", "J-40#3"]]);
  assert.equal((await lineColours(all)).get("PRD-009#2"), "replaced");
});
