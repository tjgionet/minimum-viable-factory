// J-136 (ADR-0045 points 1, 3 and 4; kit 0.13.0 section 7): the proof query proves criteria; jobs, lines and outcomes
// are computed from them. A port of the kit's proven_criterion_ids, source_status, proven_job_ids and met_outcome_ids,
// over the product store J-135 builds.
//   src/proof/tree.ts
//     provenCriterionIds(store, requiredChecks, now, o?) -> the live criteria (not replaced) such that, for every
//       required check type, at least one test proving the criterion ("proves" edge test -> criterion, the test not
//       superseded) passed at its latest run and none failed; for the integration check a record's per-test results
//       (J-134) count for the criteria those tests name, else the file's result; and no open challenge on it.
//     sourceStatus(store, requiredChecks, now) -> Map<line id, "met" | "unmet" | "replaced" | "unserved"> for every
//       outcome line: unserved with no criterion serving it; replaced when every criterion serving it is replaced;
//       met when every live one is proven; else unmet.
//     metOutcomeIds(store, requiredChecks, now) -> outcomes with at least one line, every line met or replaced.
//   src/proof/proven.ts  provenJobIds: a job whose tests' latest records name criteria (J-133's switch) is proven only
//     if it pursues at least one live criterion and every live criterion it pursues is in provenCriterionIds; its
//     other rules (checks over its tests, challenges, inherited requirements) still hold. Others keep today's rule.
// No network calls. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { metOutcomeIds, provenCriterionIds, sourceStatus } from "../../src/proof/tree.ts";
import { provenJobIds } from "../../src/proof/proven.ts";
import { SUPERSEDES } from "../../src/planning/criteria.ts";
import { outcomeLines, parseProductJobs, PRODUCT_CHECKS, productStore, sourceCriteria } from "../../src/build-job/product-jobs.ts";

const PRD = (lines: string) => `# PRD-009: v9

## Done when
${lines}

## Criteria
- PRD-009-C1 Board fits before play [subject: board fits on screen; serves 1]
- PRD-009-C2 Board fits during play [subject: board fits on screen; serves 1]
- PRD-009-C3 No words on screen [subject: words on screen; serves 2]
- PRD-009-C4 The old title shows [subject: game name; serves 3]

## Jobs

### J-50 Fit the board
Requires: none. Anchors: \`src/\`.
Pursues: PRD-009-C1, PRD-009-C2.

### J-51 Remove words
Requires: none. Anchors: \`src/\`.
Pursues: PRD-009-C3, PRD-009-C2.
`;
const GRAPH = `# Graph

## Outcomes

| ID | Outcome | Factory outcome |
|---|---|---|
| [PRD-009](prd/PRD-009-v9.md) | v9 | outcomes/v9.md |

## Jobs

| Job | Title | Requires | Anchors | Status |
|---|---|---|---|---|
| J-50 | Fit the board |  | \`src/\` | open |
| J-51 | Remove words |  | \`src/\` | open |
`;
const THREE = "- The board fits\n- Nothing needs reading\n- The old title shows";
const FOUR = THREE + "\n- Everything else still works";
const NOW = new Date(Date.UTC(2026, 11, 24, 23));
const A = "tests/J-50/a.spec.ts", B = "tests/J-50/b.spec.ts", C = "tests/J-51/c.spec.ts";
type F = { file: string; job: string; passed: boolean; names: string[]; tests?: { name: string; criteria: string[]; passed: boolean }[] };

async function store(lines: string, files: F[]) {
  const read = (p: string) => (p === "prd/PRD-009-v9.md" ? PRD(lines) : undefined);
  const s = await productStore(parseProductJobs(GRAPH, read), undefined, { lines: outcomeLines(GRAPH, read), criteria: sourceCriteria(GRAPH, read) });
  await s.addEdge({ src: "PRD-009-C1", dst: "PRD-009-C4", kind: SUPERSEDES }); // a later criterion replaced C4
  for (const f of files) {
    await s.addNode({ id: f.file, graph: "exploration", kind: "test", title: f.file, payload: { job: f.job } });
    await s.addEdge({ src: f.file, dst: f.job, kind: "proves" });
    for (const c of f.names) await s.addEdge({ src: f.file, dst: c, kind: "proves" });
    await s.recordEvidence({ testNode: f.file, checkType: "integration", passed: f.passed, runAt: new Date(0), commit: "a".repeat(40), runLink: "l", criteria: f.names, ...(f.tests ? { tests: f.tests } : {}) });
    await s.recordEvidence({ testNode: f.file, checkType: "type_check", passed: true, runAt: new Date(0), commit: "a".repeat(40), runLink: "l" });
  }
  return s;
}
const FILES = (bPasses: boolean): F[] => [
  { file: A, job: "J-50", passed: true, names: ["PRD-009-C1", "PRD-009-C2"] },
  { file: B, job: "J-50", passed: bPasses, names: ["PRD-009-C2"] },
  { file: C, job: "J-51", passed: true, names: ["PRD-009-C3"] },
];

test("a criterion is proven when every test proving it passes; one failing test unproves only its own", async () => {
  const s = await store(THREE, FILES(false));
  assert.deepEqual((await provenCriterionIds(s, PRODUCT_CHECKS, NOW)).sort(), ["PRD-009-C1", "PRD-009-C3"]);
  assert.deepEqual((await provenJobIds(s, PRODUCT_CHECKS, NOW)).sort(), [], "each job pursues PRD-009-C2, which is red");
  assert.deepEqual([...(await sourceStatus(s, PRODUCT_CHECKS, NOW))], [["PRD-009#1", "unmet"], ["PRD-009#2", "met"], ["PRD-009#3", "replaced"]]);
  assert.deepEqual(await metOutcomeIds(s, PRODUCT_CHECKS, NOW), []);
});

test("once its tests pass, every job is proven and the outcome is met; an unserved line holds it back", async () => {
  const s = await store(THREE, FILES(true));
  assert.deepEqual((await provenJobIds(s, PRODUCT_CHECKS, NOW)).sort(), ["J-50", "J-51"], "two jobs pursue one criterion");
  assert.deepEqual(await metOutcomeIds(s, PRODUCT_CHECKS, NOW), ["PRD-009"]);
  const four = await store(FOUR, FILES(true));
  assert.equal((await sourceStatus(four, PRODUCT_CHECKS, NOW)).get("PRD-009#4"), "unserved");
  assert.deepEqual(await metOutcomeIds(four, PRODUCT_CHECKS, NOW), []);
});

test("per-test results decide for the criteria each test names; a challenge on a criterion blocks it", async () => {
  const s = await store(THREE, [
    { file: A, job: "J-50", passed: false, names: ["PRD-009-C1", "PRD-009-C2"],
      tests: [{ name: "fits [PRD-009-C1]", criteria: ["PRD-009-C1"], passed: true }, { name: "fits later [PRD-009-C2]", criteria: ["PRD-009-C2"], passed: false }] },
    { file: C, job: "J-51", passed: true, names: ["PRD-009-C3"] },
  ]);
  assert.deepEqual((await provenCriterionIds(s, PRODUCT_CHECKS, NOW)).sort(), ["PRD-009-C1", "PRD-009-C3"]);

  const ok = await store(THREE, FILES(true));
  await ok.addNode({ id: "f-1", graph: "exploration", kind: "finding", title: "hollow?", payload: {} });
  await ok.addEdge({ src: "f-1", dst: "PRD-009-C3", kind: "challenges" });
  assert.ok(!(await provenCriterionIds(ok, PRODUCT_CHECKS, NOW)).includes("PRD-009-C3"));
  assert.ok(!(await provenJobIds(ok, PRODUCT_CHECKS, NOW)).includes("J-51"));
  assert.ok((await provenJobIds(ok, PRODUCT_CHECKS, NOW)).includes("J-50"));
});

test("a criterion no test proves keeps the jobs pursuing it unproven, once their tests name criteria", async () => {
  const s = await store(THREE, [{ file: A, job: "J-50", passed: true, names: ["PRD-009-C1", "PRD-009-C2"] }]);
  assert.ok((await provenJobIds(s, PRODUCT_CHECKS, NOW)).includes("J-50"));
  assert.ok(!(await provenJobIds(s, PRODUCT_CHECKS, NOW)).includes("J-51"), "J-51 has no test at all");
  const t = await store(THREE, [{ file: A, job: "J-50", passed: true, names: ["PRD-009-C1"] }, { file: C, job: "J-51", passed: true, names: ["PRD-009-C3"] }]);
  assert.deepEqual((await provenJobIds(t, PRODUCT_CHECKS, NOW)).sort(), [], "no test proves PRD-009-C2, which both pursue");
});
