// J-184 (ADR-0050 points 1 and 3; kit 0.21.0 job_requeues, unfinished_job_ids): how often a job comes back, and which.
//   src/store/deliveries.ts  lastDelivered(store, job) -> ISO time of its latest final delivery; for a job built before
//     deliveries were recorded, when its tests first passed; undefined if never delivered.
//   src/store/attempts.ts    REQUEUE_LIMIT = 5; ATTEMPT_LIMIT = 6, a first try and its re-queues. refusedAttempts counts
//     from the later of the last delivery and the owner's send-back. A delivered job has only its five re-queues.
//   src/coordinator/frontier.ts  a delivered job returns for a criterion that is not proven only if no job not yet
//     delivered pursues it and it is the one delivered last.
// No network calls. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { frontierJobs } from "../../src/coordinator/frontier.ts";
import { productStore, type ProductJob } from "../../src/build-job/product-jobs.ts";
import { ATTEMPT_LIMIT, isEscalated, recordRefusedAttempt, refusedAttempts, REQUEUE_LIMIT } from "../../src/store/attempts.ts";
import { lastDelivered, recordDelivery } from "../../src/store/deliveries.ts";
import type { CheckType, GraphStore } from "../../src/store/graph-store.ts";

const CHECKS: CheckType[] = ["integration", "type_check"];
const NOW = new Date("2026-12-26T18:00:00Z");
const at = (minute: number) => new Date(Date.UTC(2026, 11, 26, 12, minute));
const job = (id: string, pursues: string[]): ProductJob => ({ id, title: id, requires: [], anchors: ["src/"], criteria: pursues.map((c) => `text of ${c}`), pursues });
const criterion = (n: number) => ({ id: `PRD-001-C${n}`, text: `criterion ${n}`, prd: "PRD-001" });
const C1 = "PRD-001-C1", C2 = "PRD-001-C2";
const product = (...jobs: ProductJob[]) => productStore(jobs, undefined, { criteria: [criterion(1), criterion(2)] });
const refuse = async (s: GraphStore, id: string, from: number, times: number) => {
  for (let n = 0; n < times; n++) await recordRefusedAttempt(s, { job: id, reason: "check_failed", detail: "test failed", at: at(from + n) });
};
const deliver = (s: GraphStore, id: string, n: number, minute: number) => recordDelivery(s, { job: id, pr: `https://github.com/o/p/pull/${n}`, stage: "implementation", mergedAt: at(minute) });
async function run(s: GraphStore, id: string, criteria: string[], passed: boolean, minute: number) {
  const t = `tests/${id}/a.test.ts`;
  if (!(await s.getNode(t))) {
    await s.addNode({ id: t, graph: "exploration", kind: "test", title: t, payload: { job: id } });
    for (const dst of [id, ...criteria]) await s.addEdge({ src: t, dst, kind: "proves" });
  }
  await s.recordEvidence({ testNode: t, checkType: "integration", passed, runAt: at(minute), commit: "a".repeat(40), runLink: "l", criteria, tests: criteria.map((c) => ({ name: c, criteria: [c], passed })) });
  await s.recordEvidence({ testNode: t, checkType: "type_check", passed: true, runAt: at(minute), commit: "a".repeat(40), runLink: "l" });
}

test("a job has a first try and five re-queues; a delivery starts the count again, with five", async () => {
  assert.deepEqual([REQUEUE_LIMIT, ATTEMPT_LIMIT], [5, 6]);
  const s = await product(job("J-1", [C1]));
  await refuse(s, "J-1", 0, 5);
  assert.deepEqual([await isEscalated(s, "J-1"), await frontierJobs(s, CHECKS, NOW)], [false, ["J-1"]], "five refusals: tried again");
  await deliver(s, "J-1", 7, 10);
  await run(s, "J-1", [C1], true, 11);
  assert.deepEqual(await frontierJobs(s, CHECKS, NOW), [], "delivered and proven");

  await run(s, "J-1", [C1], false, 20);
  assert.deepEqual(await refusedAttempts(s, "J-1"), [], "the refusals before the delivery no longer count");
  await refuse(s, "J-1", 21, 4);
  assert.deepEqual(await frontierJobs(s, CHECKS, NOW), ["J-1"], "four re-queues since: tried again");
  await refuse(s, "J-1", 25, 1);
  assert.deepEqual([await isEscalated(s, "J-1"), await frontierJobs(s, CHECKS, NOW)], [true, []], "five re-queues since: the owner's");
});

test("a job built before deliveries were recorded counts from when its tests first passed", async () => {
  const s = await product(job("J-1", [C1]));
  assert.equal(await lastDelivered(s, "J-1"), undefined);
  await refuse(s, "J-1", 0, 3);
  await run(s, "J-1", [C1], false, 4);
  assert.equal(await lastDelivered(s, "J-1"), undefined, "a failing run is not a delivery");
  await run(s, "J-1", [C1], true, 5);
  await run(s, "J-1", [C1], true, 9);
  assert.equal(await lastDelivered(s, "J-1"), at(5).toISOString());
  assert.deepEqual(await refusedAttempts(s, "J-1"), []);
});

test("for a criterion that turned red, only the job delivered last returns, and none while an undelivered job pursues it", async () => {
  // J-2 is delivered first here, so the order is the deliveries', not the IDs'.
  const red = async (...more: ProductJob[]) => {
    const s = await product(job("J-1", [C1]), job("J-2", [C1, C2]), ...more);
    await deliver(s, "J-2", 2, 1);
    await deliver(s, "J-1", 3, 2);
    await run(s, "J-1", [C1], false, 5);
    await run(s, "J-2", [C2], true, 5);
    return s;
  };
  assert.deepEqual(await frontierJobs(await red(), CHECKS, NOW), ["J-1"]);
  assert.deepEqual(await frontierJobs(await red(job("J-3", [C1])), CHECKS, NOW), ["J-3"], "J-3 will prove it");
  // J-2's own criterion is red too: it returns for that one.
  const both = await red();
  await run(both, "J-2", [C2], false, 6);
  assert.deepEqual((await frontierJobs(both, CHECKS, NOW)).sort(), ["J-1", "J-2"]);
});
