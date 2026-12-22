// J-104 (kit SPEC section 5, the frontier), approved by the owner on 2026-12-22: a job that is red on the product's
// main ranks first on the frontier.
// Why: on tictactoe, J-24 was reopened by a new test (tictactoe #118) while the frontier still ranked J-27 first;
// J-27's tests merged, and then each job's code failed on the other's tests (J-27's code, #120, was refused only by
// J-24's test). Since the build takes the top of the frontier, a red job is rebuilt before any other job starts.
//   src/coordinator/frontier.ts  frontierJobs: an eligible job is red on main when one of its proving tests, not
//     superseded, has a failing latest run of any check type. Red jobs come first; within each group the order is as
//     before (`requires` depth, then priority, then id). Eligibility does not change.
// No network calls. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { frontierJobs } from "../../src/coordinator/frontier.ts";
import { productStore, type ProductJob } from "../../src/build-job/product-jobs.ts";
import type { CheckType, GraphStore } from "../../src/store/graph-store.ts";

const CHECKS: CheckType[] = ["integration", "type_check"];
const NOW = new Date("2026-12-22T18:00:00Z");
const job = (id: string, requires: string[] = []): ProductJob => ({ id, title: `job ${id}`, requires, anchors: ["src/"], criteria: [] });

async function evidence(s: GraphStore, jobId: string, file: string, results: { integration: boolean; type_check: boolean }, minute: number) {
  if (!(await s.getNode(file))) await s.addNode({ id: file, graph: "exploration", kind: "test", title: file, payload: { job: jobId } });
  if (!(await s.listEdges({ kind: "proves", src: file, dst: jobId })).length) await s.addEdge({ src: file, dst: jobId, kind: "proves" });
  for (const checkType of CHECKS) {
    await s.recordEvidence({ testNode: file, checkType, passed: results[checkType as "integration" | "type_check"], runAt: new Date(Date.UTC(2026, 11, 22, 12, minute)), commit: "a".repeat(40), runLink: `https://github.com/o/p/actions/runs/${minute}` });
  }
}

test("a job whose tests fail on main ranks before jobs that come earlier in the usual order", async () => {
  const s = await productStore([job("J-24"), job("J-25"), job("J-27")]);
  assert.deepEqual(await frontierJobs(s, CHECKS, NOW), ["J-24", "J-25", "J-27"], "no job red: the usual order");
  await evidence(s, "J-27", "tests/J-27/a.spec.ts", { integration: false, type_check: true }, 1);
  assert.deepEqual(await frontierJobs(s, CHECKS, NOW), ["J-27", "J-24", "J-25"]);
});

test("a failing type check alone makes a job red; a later passing run of every check does not", async () => {
  const s = await productStore([job("J-1"), job("J-2")]);
  await evidence(s, "J-2", "tests/J-2/a.test.ts", { integration: true, type_check: false }, 1);
  assert.deepEqual(await frontierJobs(s, CHECKS, NOW), ["J-2", "J-1"]);
  await evidence(s, "J-2", "tests/J-2/b.test.ts", { integration: false, type_check: false }, 2);
  await evidence(s, "J-2", "tests/J-2/a.test.ts", { integration: true, type_check: true }, 3);
  await evidence(s, "J-2", "tests/J-2/b.test.ts", { integration: true, type_check: true }, 3);
  assert.deepEqual(await frontierJobs(s, CHECKS, NOW), ["J-1"], "J-2 is proven now, so off the frontier");
});

test("several red jobs keep the usual order among themselves, ahead of the rest", async () => {
  const s = await productStore([job("J-1"), job("J-2"), job("J-3", ["J-1"]), job("J-4")]);
  await evidence(s, "J-1", "tests/J-1/a.test.ts", { integration: true, type_check: true }, 1);
  await evidence(s, "J-4", "tests/J-4/a.test.ts", { integration: false, type_check: true }, 2);
  await evidence(s, "J-3", "tests/J-3/a.test.ts", { integration: false, type_check: true }, 2);
  assert.deepEqual(await frontierJobs(s, CHECKS, NOW), ["J-4", "J-3", "J-2"], "red J-4 (depth 0) before red J-3 (depth 1), then J-2");
});

test("a superseded test's failing run does not make its job red", async () => {
  const s = await productStore([job("J-1"), job("J-2")]);
  await evidence(s, "J-2", "tests/J-2/old.test.ts", { integration: false, type_check: false }, 1);
  await s.setStatus("tests/J-2/old.test.ts", "superseded");
  assert.deepEqual(await frontierJobs(s, CHECKS, NOW), ["J-1", "J-2"]);
});
