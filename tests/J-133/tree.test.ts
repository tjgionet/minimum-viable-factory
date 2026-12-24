// J-133 (ADR-0042 points 1 and 5): the tree is walked from an outcome's lines to evidence. Criteria serve an
// outcome's "Done when" lines, tests prove criteria, and the gaps are listed by code.
// Why: J-126 made criteria nodes, but tests still proved only their job: tictactoe J-33's four criteria looked proven
// through one test file, nothing said which test covered which criterion, and nothing linked them to v8's second line
// (owner, 2026-12-23).
//   src/planning/criteria.ts
//     splitCriterion(line) also reads "serves N[, M]" in the tag: "[subject: x; serves 2]" -> serves: [2].
//     criterionTags(name) -> the J-n#m IDs a test's name names, in "[J-33#1]" or "[J-33#1, J-33#3]"; stripCriterionTags(name).
//     testCriteria(source) -> { name, criteria }[] for each named test of a test file (planning/locked-tests testNames).
//   src/reviewer/reviewer.ts  prdJobs(text) lines serves up with criteria; doneWhenOf(text) -> the "## Done when" lines.
//   src/build-job/product-jobs.ts
//     ProductJob.prd (its PRD's ID) and serves; outcomeLines(graph, readPrd) -> { id: "PRD-008#2", prd, text }[];
//     productStore(jobs, records, { lines }) adds each line as a node (graph "prd", kind OUTCOME_LINE) and a
//     "derived_from" edge from each criterion to each line it serves.
//   src/store/graph-store.ts  Evidence.criteria?: the criteria the file's tests named at the commit (integration only).
//   src/proof/proven.ts  a job whose proving tests' latest integration evidence names criteria is proven only if
//     each of its live criteria is named by a proving test whose latest integration run passed. Evidence without
//     criteria (recorded before J-133) keeps the old rule.
//   src/planning/gaps.ts  linesWithoutCriteria, criteriaWithoutPassingTests, testsNamingNoCriterion.
// No network calls. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { criterionTags, splitCriterion, stripCriterionTags, testCriteria, SUPERSEDES } from "../../src/planning/criteria.ts";
import { doneWhenOf, prdJobs } from "../../src/reviewer/reviewer.ts";
import { OUTCOME_LINE, outcomeLines, parseProductJobs, PRODUCT_CHECKS, productStore, type ProductJob } from "../../src/build-job/product-jobs.ts";
import { provenJobIds } from "../../src/proof/proven.ts";
import { criteriaWithoutPassingTests, linesWithoutCriteria, testsNamingNoCriterion } from "../../src/planning/gaps.ts";

const PRD = `# PRD-008: v8

Outcome: outcomes/v8.md in tjgionet/minimum-viable-factory, approved by the owner.

## Done when
- No title is shown
- The screen still fits a phone
- Everything else still works

## Jobs

### J-32 Remove the title
Requires: none. Anchors: \`src/\`.

- No title is visible at any state [subject: game name; serves 1]
- The title element is hidden if present [subject: game name; serves 1]

### J-33 Fit the phone
Requires: J-32. Anchors: \`src/\`.

- The board fits before the first move [subject: board fits on screen; serves 2]
- Nothing overflows sideways [subject: panels fit on screen; serves 2, 3]
`;
const GRAPH = `# Graph

## Outcomes

| ID | Outcome | Factory outcome |
|---|---|---|
| [PRD-008](prd/PRD-008-v8.md) | v8 | outcomes/v8.md |

## Jobs

| Job | Title | Requires | Anchors | Status |
|---|---|---|---|---|
| J-32 | Remove the title |  | \`src/\` | open |
| J-33 | Fit the phone | J-32 | \`src/\` | open |
`;
const read = (p: string) => (p === "prd/PRD-008-v8.md" ? PRD : undefined);
const T = (h: number) => new Date(Date.UTC(2026, 11, 24, h));
const NOW = T(23);

test("a criterion names the outcome lines it serves, and a test names the criteria it proves", () => {
  assert.deepEqual(splitCriterion("Board fits [subject: board fits on screen; serves 2]").serves, [2]);
  assert.deepEqual(splitCriterion("Fits [subject: x; refines J-1#2; serves 2, 3]").serves, [2, 3]);
  assert.equal(splitCriterion("Fits [subject: x]").serves, undefined);
  assert.throws(() => splitCriterion("Fits [subject: x; serves two]"));
  assert.throws(() => splitCriterion("Fits [subject: x; serves 0]"));

  assert.deepEqual(criterionTags("criterion 1: board visible [J-33#1]"), ["J-33#1"]);
  assert.deepEqual(criterionTags("[J-33#1, J-33#3] board and button visible"), ["J-33#1", "J-33#3"]);
  assert.deepEqual(criterionTags("no tag here, J-33#1 in prose"), []);
  assert.equal(stripCriterionTags("board visible [J-33#1, J-33#3]"), "board visible");
  assert.equal(stripCriterionTags("[J-33#1] board visible"), "board visible");

  const source = `import { test } from '@playwright/test';
test('board visible [J-33#1]', async () => {});
test("overflow [J-33#2, J-33#1]", async () => {});
test('helper check', async () => {});
`;
  assert.deepEqual(testCriteria(source), [
    { name: "board visible [J-33#1]", criteria: ["J-33#1"] },
    { name: "overflow [J-33#2, J-33#1]", criteria: ["J-33#2", "J-33#1"] },
    { name: "helper check", criteria: [] },
  ]);
});

test("a PRD's Done when lines are read, and serves lines up with criteria", () => {
  assert.deepEqual(doneWhenOf(PRD), ["No title is shown", "The screen still fits a phone", "Everything else still works"]);
  const jobs = prdJobs(PRD);
  assert.deepEqual(jobs.find((j) => j.id === "J-33")!.serves, [[2], [2, 3]]);
  assert.deepEqual(outcomeLines(GRAPH, read).map((l) => [l.id, l.prd, l.text]), [
    ["PRD-008#1", "PRD-008", "No title is shown"],
    ["PRD-008#2", "PRD-008", "The screen still fits a phone"],
    ["PRD-008#3", "PRD-008", "Everything else still works"],
  ]);
  const parsed = parseProductJobs(GRAPH, read);
  assert.equal(parsed.find((j) => j.id === "J-33")!.prd, "PRD-008");
});

async function store(o: { evidence?: { file: string; job: string; passed: boolean; criteria?: string[]; at?: Date }[]; replaced?: [string, string][] } = {}) {
  const jobs: ProductJob[] = parseProductJobs(GRAPH, read);
  const s = await productStore(jobs, undefined, { lines: outcomeLines(GRAPH, read) });
  for (const e of o.evidence ?? []) {
    if (!(await s.getNode(e.file))) await s.addNode({ id: e.file, graph: "exploration", kind: "test", title: e.file, payload: { job: e.job } });
    if (!(await s.listEdges({ kind: "proves", src: e.file, dst: e.job })).length) await s.addEdge({ src: e.file, dst: e.job, kind: "proves" });
    await s.recordEvidence({ testNode: e.file, checkType: "integration", passed: e.passed, runAt: e.at ?? T(1), commit: "a".repeat(40), runLink: "https://x/1", ...(e.criteria ? { criteria: e.criteria } : {}) });
    await s.recordEvidence({ testNode: e.file, checkType: "type_check", passed: true, runAt: e.at ?? T(1), commit: "a".repeat(40), runLink: "https://x/2" });
  }
  for (const [by, old] of o.replaced ?? []) await s.addEdge({ src: by, dst: old, kind: SUPERSEDES });
  return s;
}

test("the store holds the outcome's lines as nodes, and each criterion's link to the lines it serves", async () => {
  const s = await store();
  const lines = await s.listNodes({ graph: "prd", kind: OUTCOME_LINE });
  assert.deepEqual(lines.map((n) => n.id).sort(), ["PRD-008#1", "PRD-008#2", "PRD-008#3"]);
  assert.equal(lines.find((n) => n.id === "PRD-008#2")!.title, "The screen still fits a phone");
  const served = async (c: string) => (await s.listEdges({ kind: "derived_from", src: c })).map((e) => e.dst).sort();
  assert.deepEqual(await served("J-33#2"), ["PRD-008#2", "PRD-008#3"]);
  assert.deepEqual(await served("J-32#1"), ["PRD-008#1"]);
});

const F32 = "tests/J-32/title.spec.ts";
const F33a = "tests/J-33/fit.spec.ts";
const F33b = "tests/J-33/overflow.spec.ts";
const J32 = { file: F32, job: "J-32", passed: true, criteria: ["J-32#1", "J-32#2"] };

test("a criterion is proven only while one of its own tests passes; the job's other criteria do not stand in", async () => {
  const both = await store({ evidence: [J32, { file: F33a, job: "J-33", passed: true, criteria: ["J-33#1"] }, { file: F33b, job: "J-33", passed: true, criteria: ["J-33#2"] }] });
  assert.deepEqual((await provenJobIds(both, PRODUCT_CHECKS, NOW)).sort(), ["J-32", "J-33"]);

  const unnamed = await store({ evidence: [J32, { file: F33a, job: "J-33", passed: true, criteria: ["J-33#1"] }] });
  assert.ok(!(await provenJobIds(unnamed, PRODUCT_CHECKS, NOW)).includes("J-33"), "J-33#2 has no test of its own");
  assert.deepEqual(await criteriaWithoutPassingTests(unnamed), ["J-33#2"]);

  const failing = await store({ evidence: [J32, { file: F33a, job: "J-33", passed: true, criteria: ["J-33#1"] }, { file: F33b, job: "J-33", passed: false, criteria: ["J-33#2"] }] });
  assert.ok(!(await provenJobIds(failing, PRODUCT_CHECKS, NOW)).includes("J-33"));
  assert.deepEqual(await criteriaWithoutPassingTests(failing), ["J-33#2"]);
  assert.ok((await provenJobIds(failing, PRODUCT_CHECKS, NOW)).includes("J-32"), "another job is untouched");
});

test("the latest run decides, a replaced criterion needs no test, and evidence from before J-133 keeps the old rule", async () => {
  const later = await store({ evidence: [J32, { file: F33a, job: "J-33", passed: true, criteria: ["J-33#1", "J-33#2"], at: T(1) }, { file: F33a, job: "J-33", passed: true, criteria: ["J-33#1"], at: T(2) }] });
  assert.deepEqual(await criteriaWithoutPassingTests(later), ["J-33#2"], "the newest record's names count");

  const replaced = await store({ evidence: [J32, { file: F33a, job: "J-33", passed: true, criteria: ["J-33#1"] }], replaced: [["J-40#1", "J-33#2"]] });
  assert.ok((await provenJobIds(replaced, PRODUCT_CHECKS, NOW)).includes("J-33"));
  assert.deepEqual(await criteriaWithoutPassingTests(replaced), []);

  const old = await store({ evidence: [{ file: F32, job: "J-32", passed: true }, { file: F33a, job: "J-33", passed: true }] });
  assert.deepEqual((await provenJobIds(old, PRODUCT_CHECKS, NOW)).sort(), ["J-32", "J-33"], "no criteria recorded: proven by the job's tests, as before");
  assert.deepEqual((await criteriaWithoutPassingTests(old)).sort(), ["J-32#1", "J-32#2", "J-33#1", "J-33#2"], "but listed as gaps");
});

test("the gap list walks the tree: lines with no criterion, and tests that name none", async () => {
  const s = await store({ evidence: [J32, { file: F33a, job: "J-33", passed: true, criteria: [] }, { file: F33b, job: "J-33", passed: true }] });
  assert.deepEqual(await testsNamingNoCriterion(s), [F33a, F33b]);
  assert.deepEqual(await linesWithoutCriteria(s), [], "every line has a criterion");

  const PRD2 = PRD.replace(" [subject: panels fit on screen; serves 2, 3]", " [subject: panels fit on screen; serves 2]");
  const jobs = parseProductJobs(GRAPH, (p) => (p === "prd/PRD-008-v8.md" ? PRD2 : undefined));
  const s2 = await productStore(jobs, undefined, { lines: outcomeLines(GRAPH, (p) => (p === "prd/PRD-008-v8.md" ? PRD2 : undefined)) });
  assert.deepEqual(await linesWithoutCriteria(s2), ["PRD-008#3"]);

  // A line whose every criterion was replaced was answered by a later outcome: not a gap.
  const s3 = await store({ replaced: [["J-40#1", "J-32#1"], ["J-40#2", "J-32#2"]] });
  assert.deepEqual(await linesWithoutCriteria(s3), []);
});
