// J-155 (ADR-0045; kit 0.19.0): the owner, 2026-12-24: "lock to one test per criterion in all places." Each live
// criterion is proven by exactly one test, and that test proves only that criterion; a criterion's cases are a table
// inside its test.
//   src/build-job/job-patch.ts checkJobPatch refuses a tests patch (criteria_tags) with a test naming more than one
//     criterion, or a criterion named by more than one of its tests.
//   src/proof/one-test.ts oneTestFindings(store) -> string[]: each live criterion with more than one live test, and
//     each test naming more than one; from each test file's latest integration record (its per-test names), or the
//     file itself when the record has none. Replaced criteria and superseded tests do not count.
//   src/gate/proof-post.ts proofCheckRun(verdict, sha, findings?): with the tree green, findings make the conclusion
//     "neutral" (it does not hold a merge) and are listed; with none, "success"; a red tree stays "failure".
// Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkJobPatch, type JobPatch } from "../../src/build-job/job-patch.ts";
import { oneTestFindings } from "../../src/proof/one-test.ts";
import { proofCheckRun } from "../../src/gate/proof-post.ts";
import { outcomeLines, parseProductJobs, productStore, sourceCriteria } from "../../src/build-job/product-jobs.ts";

const CTX = { factoryRepository: "tjgionet/minimum-viable-factory", granted: ["tjgionet/tictactoe"], anchors: ["src/"], criteria: ["PRD-009-C1", "PRD-009-C2"] };
const patch = (...names: string[]): JobPatch => ({
  repository: "tjgionet/tictactoe", job: "J-50", stage: "tests", baseSha: "a".repeat(40), title: "J-50: tests",
  files: [{ path: "tests/J-50/win.spec.ts", content: `import { test } from '@playwright/test';\n${names.map((n) => `test('${n}', async () => {});`).join("\n")}\n` }],
});

test("the gate refuses a test of two criteria, and two tests of one", () => {
  assert.deepEqual(checkJobPatch(patch("any line wins [PRD-009-C1]", "a full board draws [PRD-009-C2]"), CTX), { ok: true });
  const both = checkJobPatch(patch("wins and draws [PRD-009-C1, PRD-009-C2]"), CTX);
  assert.equal(both.ok, false);
  assert.match((both as { detail: string }).detail, /one test per criterion/);
  const twice = checkJobPatch(patch("rows win [PRD-009-C1]", "columns win [PRD-009-C1]", "a full board draws [PRD-009-C2]"), CTX);
  assert.equal(twice.ok, false);
  assert.match((twice as { detail: string }).detail, /PRD-009-C1.*one test per criterion/);
});

const PRD = "# PRD-009: v9\n\n## Done when\n- Wins are seen\n\n## Criteria\n- PRD-009-C1 A win is detected on any line [subject: win; serves 1]\n- PRD-009-C2 A full board draws [subject: draw; serves 1]\n\n## Jobs\n\n### J-50 Win\nRequires: none. Anchors: `src/`.\nPursues: PRD-009-C1, PRD-009-C2.\n";
const GRAPH = "# Graph\n\n## Outcomes\n\n| ID | Outcome | Factory outcome |\n|---|---|---|\n| [PRD-009](prd/PRD-009-v9.md) | v9 | outcomes/v9.md |\n\n## Jobs\n\n| Job | Title | Requires | Anchors | Status |\n|---|---|---|---|---|\n| J-50 | Win |  | `src/` | open |\n";

test("the proof check lists each criterion with more than one test, and each test of more than one criterion", async () => {
  const read = (p: string) => (p === "prd/PRD-009-v9.md" ? PRD : undefined);
  const s = await productStore(parseProductJobs(GRAPH, read), undefined, { lines: outcomeLines(GRAPH, read), criteria: sourceCriteria(GRAPH, read) });
  const file = async (path: string, tests: { name: string; criteria: string[] }[]) => {
    await s.addNode({ id: path, graph: "exploration", kind: "test", title: path, payload: { job: "J-50" } });
    for (const c of new Set(tests.flatMap((t) => t.criteria))) await s.addEdge({ src: path, dst: c, kind: "proves" });
    await s.recordEvidence({ testNode: path, checkType: "integration", passed: true, runAt: new Date(0), commit: "a".repeat(40), runLink: "l", criteria: [...new Set(tests.flatMap((t) => t.criteria))], tests: tests.map((t) => ({ ...t, passed: true })) });
  };
  await file("tests/J-50/a.spec.ts", [{ name: "rows win [PRD-009-C1]", criteria: ["PRD-009-C1"] }]);
  assert.deepEqual(await oneTestFindings(s), []);
  await file("tests/J-50/b.spec.ts", [{ name: "columns win [PRD-009-C1]", criteria: ["PRD-009-C1"] }, { name: "wins and draws [PRD-009-C1, PRD-009-C2]", criteria: ["PRD-009-C1", "PRD-009-C2"] }]);
  const f = await oneTestFindings(s);
  assert.ok(f.some((x) => /PRD-009-C1 has 3 tests/.test(x)));
  assert.ok(f.some((x) => /wins and draws/.test(x) && /2 criteria/.test(x)));
  assert.ok(!f.some((x) => /PRD-009-C2 has/.test(x)));
  await s.setStatus("tests/J-50/b.spec.ts", "superseded");
  assert.deepEqual(await oneTestFindings(s), []);
});

test("findings make a green proof check neutral, and are listed", () => {
  const sha = "b".repeat(40);
  assert.equal(proofCheckRun({ green: true, summary: [] }, sha).conclusion, "success");
  const n = proofCheckRun({ green: true, summary: [] }, sha, ["PRD-009-C1 has 3 tests"]);
  assert.equal(n.conclusion, "neutral");
  assert.match(n.output.summary, /PRD-009-C1 has 3 tests/);
  assert.equal(proofCheckRun({ green: false, summary: ["PRD-009#1 is unmet"] }, sha, ["PRD-009-C1 has 3 tests"]).conclusion, "failure");
});
