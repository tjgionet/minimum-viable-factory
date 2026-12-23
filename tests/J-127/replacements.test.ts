// J-127 (ADR-0042): a new outcome names the criteria it replaces; only a replacement reaches the owner.
//   src/planning/criteria.ts
//     splitCriterion: the tag may name replaced criteria, "[subject: <label>; replaces J-4#8, J-5#2]" -> replaces
//     pendingReplacements(store, "criterion") -> [{ by, replaces }] a PRD states with no "supersedes" link yet
//     replacedCriteria(store) -> the criteria a "supersedes" link between criteria replaces
//   src/coordinator/frontier.ts: a job with a pending replacement is not on the frontier
//   src/gate/replace-criterion.ts confirmReplacement(store, { by, replaces, actor, owner }): only the owner, only a
//     pending replacement; records "supersedes" from by to replaces. Workflow replace-criterion.yml runs it.
//   src/gate/test-change.ts: rule "replaced-criterion": a test of a job one of whose criteria the owner confirmed as
//     replaced may change (facts.replacedJobs, from replacedCriteria)
//   PRODUCT_OWNER_PLANNING_RULES tell the product owner to tag subjects and replacements.
// No network calls. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { pendingReplacements, replacedCriteria, splitCriterion } from "../../src/planning/criteria.ts";
import { CRITERION_NODE, parseProductJobs, PRODUCT_CHECKS, productStore } from "../../src/build-job/product-jobs.ts";
import { frontierJobs } from "../../src/coordinator/frontier.ts";
import { confirmReplacement } from "../../src/gate/replace-criterion.ts";
import { checkTestChange } from "../../src/gate/test-change.ts";
import { testChangeFacts } from "../../src/gate/test-change-facts.ts";
import { PRODUCT_OWNER_PLANNING_RULES } from "../../src/product-owner/product-owner.ts";
import { GRAPH, PRD, PRD_PATH } from "../J-103/tictactoe.ts";

test("a tag names the criteria a criterion replaces; a malformed list is refused", () => {
  assert.deepEqual(splitCriterion("About one second [subject: robot turn timing; replaces J-4#8, J-5#2]"), { text: "About one second", subject: "robot turn timing", replaces: ["J-4#8", "J-5#2"] });
  assert.throws(() => splitCriterion("x [subject: t; replace J-4]"));
});

// J-6 replaces J-4's first criterion.
const PRD2 = PRD.replace("- A single visible button starts a new game from the initial empty-board state",
  "- A single visible button starts a new game from the initial empty-board state [subject: new game; replaces J-4#1]");
const JOBS = parseProductJobs(GRAPH, (p) => (p === PRD_PATH ? PRD2 : undefined));
const T = new Date("2026-12-23T12:00:00Z");

async function provenUpTo(store: Awaited<ReturnType<typeof productStore>>, last: number) {
  for (let n = 1; n <= last; n++) {
    const t = `tests/J-${n}/a.spec.ts`;
    await store.addNode({ id: t, graph: "exploration", kind: "test", title: t, payload: { job: `J-${n}` } });
    await store.addEdge({ src: t, dst: `J-${n}`, kind: "proves" });
    for (const checkType of PRODUCT_CHECKS) await store.recordEvidence({ testNode: t, checkType, passed: true, runAt: T, commit: "c".repeat(40), runLink: "https://github.com/o/p/actions/runs/1" });
  }
}

test("a pending replacement holds its job off the frontier until the owner's yes", async () => {
  const store = await productStore(JOBS);
  await provenUpTo(store, 5);
  assert.deepEqual(await pendingReplacements(store as never, CRITERION_NODE), [{ by: "J-6#1", replaces: "J-4#1" }]);
  assert.ok(!(await frontierJobs(store, PRODUCT_CHECKS, T)).includes("J-6"), "J-6 waits for the owner");

  assert.equal((await confirmReplacement(store, { by: "J-6#1", replaces: "J-4#1", actor: "someone", owner: "tjgionet" })).ok, false, "only the owner");
  assert.equal((await confirmReplacement(store, { by: "J-6#1", replaces: "J-4#2", actor: "tjgionet", owner: "tjgionet" })).ok, false, "only a stated replacement");
  assert.ok((await confirmReplacement(store, { by: "J-6#1", replaces: "J-4#1", actor: "tjgionet", owner: "tjgionet" })).ok);
  assert.deepEqual(await pendingReplacements(store as never, CRITERION_NODE), []);
  assert.deepEqual([...(await replacedCriteria(store as never))], ["J-4#1"]);
  assert.ok((await frontierJobs(store, PRODUCT_CHECKS, T)).includes("J-6"), "after the owner's yes J-6 is on the frontier");
});

test("after the owner's yes, the replaced criterion's job's tests may change by rule", async () => {
  const store = await productStore(JOBS);
  await provenUpTo(store, 5);
  await confirmReplacement(store, { by: "J-6#1", replaces: "J-4#1", actor: "tjgionet", owner: "tjgionet" });
  const facts = await testChangeFacts(store, { prds: [], requiredChecks: PRODUCT_CHECKS, now: T });
  const r = checkTestChange([{ path: "tests/J-4/a.spec.ts", status: "modified", before: "test('a', () => {});", after: "test('a', () => {}); // new timing" }], facts);
  assert.ok(r.ok, JSON.stringify(r));
  assert.equal(r.ok && r.rules[0]!.rule, "replaced-criterion");
  const other = checkTestChange([{ path: "tests/J-5/a.spec.ts", status: "modified", before: "test('a', () => {});", after: "test('a', () => {}); //" }], facts);
  assert.equal(other.ok, false, "a job with no replaced criterion still needs another rule");
});

test("the product owner is told to tag subjects and replacements, and the owner's yes has its workflow", () => {
  assert.match(PRODUCT_OWNER_PLANNING_RULES, /\[subject: /);
  assert.match(PRODUCT_OWNER_PLANNING_RULES, /replaces J-n#m/);
  const wf = readFileSync(new URL("../../.github/workflows/replace-criterion.yml", import.meta.url), "utf8");
  assert.match(wf, /environment: factory-gate/);
  assert.match(wf, /if: github\.repository == 'tjgionet\/minimum-viable-factory' && github\.actor == github\.repository_owner/);
  assert.match(wf, /run: node src\/gate\/replace-criterion-cli\.ts/);
});
