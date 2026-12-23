// J-125 (ADR-0041): the facts the rules read, the record of a change, and the gate's path that merges a tests pull
// request only under a rule.
//   src/gate/test-change-facts.ts
//     ownTypeErrors(typecheckText) -> test files with a type error other than TS2307 (a module not there yet)
//     testChangeFacts(store, { prds, requiredChecks, now, typecheckText? }) -> { prds, proven, everPassed, typeErrors,
//       flaky }: everPassed, jobs with any passing evidence; flaky, test nodes with a pass and a fail of one check
//       type at one commit
//     recordTestChange(store, { pr, commit, rules, at }) -> an exploration node of kind TEST_CHANGE_RECORD
//   src/gate/test-change-cli.ts (workflow test-change.yml, factory-gate, the owner's only): merges the pull request
//     only after checkTestChange allows it, with typecheck passing, and test passing unless every changed file is a
//     new file or an unproven job's own; otherwise nothing is merged and the change waits for the owner.
// No network calls. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ownTypeErrors, recordTestChange, TEST_CHANGE_RECORD, testChangeFacts } from "../../src/gate/test-change-facts.ts";
import { parseProductJobs, PRODUCT_CHECKS, productStore } from "../../src/build-job/product-jobs.ts";
import { GRAPH, PRD, PRD_PATH } from "../J-103/tictactoe.ts";

const JOBS = parseProductJobs(GRAPH, (p) => (p === PRD_PATH ? PRD : undefined));
const T = (m: number) => new Date(Date.UTC(2026, 11, 23, 12, m));

test("only a test file's own type errors count; a missing module does not", () => {
  const text = [
    "tests/J-29/block.spec.ts(301,11): error TS2322: Type 'number' is not assignable to type 'Timeout'.",
    "tests/J-30/dim.spec.ts(3,20): error TS2307: Cannot find module '../../src/dim.ts'.",
    "src/main.ts(1,1): error TS2322: x",
  ].join("\n");
  assert.deepEqual([...ownTypeErrors(text)], ["tests/J-29/block.spec.ts"]);
});

test("facts: proven jobs, jobs that ever passed, and flaky tests, from the records", async () => {
  const store = await productStore(JOBS);
  const add = async (job: string, file: string, runs: [string, boolean, number][]) => {
    await store.addNode({ id: file, graph: "exploration", kind: "test", title: file, payload: { job } });
    await store.addEdge({ src: file, dst: job, kind: "proves" });
    for (const [commit, passed, m] of runs) for (const checkType of PRODUCT_CHECKS) await store.recordEvidence({ testNode: file, checkType, passed, runAt: T(m), commit, runLink: "https://github.com/o/p/actions/runs/1" });
  };
  await add("J-1", "tests/J-1/a.test.ts", [["c1", true, 1]]);
  await add("J-2", "tests/J-2/b.spec.ts", [["c1", true, 1], ["c1", false, 2]]);
  await add("J-3", "tests/J-3/c.spec.ts", [["c1", false, 1]]);
  const f = await testChangeFacts(store, { prds: ["x"], requiredChecks: PRODUCT_CHECKS, now: T(30) });
  assert.ok(f.proven.has("J-1"));
  assert.ok(!f.proven.has("J-3"));
  assert.deepEqual([...f.everPassed].sort(), ["J-1", "J-2"]);
  assert.deepEqual([...f.flaky], ["tests/J-2/b.spec.ts"]);
  assert.deepEqual(f.prds, ["x"]);
});

test("a merged change is recorded with each file's rule and evidence", async () => {
  const store = await productStore(JOBS);
  const id = await recordTestChange(store, { pr: "https://github.com/tjgionet/tictactoe/pull/9", commit: "c".repeat(40), rules: [{ path: "tests/J-5/r.spec.ts", rule: "own-unproven", evidence: "J-5 is not proven" }], at: T(0) });
  const n = await store.getNode(id);
  assert.equal(n?.kind, TEST_CHANGE_RECORD);
  assert.deepEqual((n?.payload as { rules: unknown[] }).rules, [{ path: "tests/J-5/r.spec.ts", rule: "own-unproven", evidence: "J-5 is not proven" }]);
});

test("the gate merges only after the rules allow it and the checks pass, in the owner's workflow", () => {
  const cli = readFileSync(new URL("../../src/gate/test-change-cli.ts", import.meta.url), "utf8");
  const decided = cli.indexOf("checkTestChange(files, facts)");
  const merged = cli.indexOf("await mergePull(");
  assert.ok(decided > 0 && merged > decided, "the rules before the merge");
  assert.match(cli.slice(decided, merged), /if \(!d\.ok\) \{ say\(`Waits for the owner/);
  assert.match(cli.slice(decided, merged), /\["typecheck", \.\.\.\(unprovenOnly \? \[\] : \["test"\]\)\]/);
  assert.match(cli.slice(merged), /recordTestChange\(store/);
  const wf = readFileSync(new URL("../../.github/workflows/test-change.yml", import.meta.url), "utf8");
  assert.match(wf, /if: github\.repository == 'tjgionet\/minimum-viable-factory' && github\.actor == github\.repository_owner/);
  assert.match(wf, /environment: factory-gate/);
  assert.match(wf, /run: node src\/gate\/test-change-cli\.ts/);
});
