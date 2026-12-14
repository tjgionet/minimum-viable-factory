// J-502: Outcomes are computed, not estimated (PRD-005; kit SPEC section 14, `workflow_outcomes` and `job_proven_at`).
// Over the last 30 days: WO1 median lead time from a job's creation to its proof, in hours; WO2 jobs proven per
// week; WO4 claim accuracy, the share of claims reporting success whose job is proven; WO5 cost and model calls per
// proven job, from the runs' recorded usage. A job is proven at its latest required evidence. Each run records them
// in state/outcomes.jsonl and prints them in its summary.
// Locked once merged: an implementation pull request may not change it (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MemoryGraphStore } from "../../src/store/memory.ts";
import { FileGraphStore } from "../../src/store/file.ts";
import type { GraphStore } from "../../src/store/graph-store.ts";
import { computeOutcomes, recordOutcomes, runSummary, type Outcomes } from "../../src/measure/outcomes.ts";

const NOW = new Date("2026-06-30T12:00:00Z");
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000);
const daysAgo = (d: number) => hoursAgo(d * 24);
const REQ = ["integration", "mutation"] as const;
const CAPS = { calls: 100, tokens: 1e6, costUsd: 50, deadline: NOW };

async function job(s: GraphStore, id: string, createdHoursAgo: number) {
  await s.addNode({ id, graph: "prd", kind: "job", title: id, payload: { createdAt: hoursAgo(createdHoursAgo).toISOString() } });
  await s.addNode({ id: `T-${id}`, graph: "exploration", kind: "test", title: `test ${id}` });
  await s.addEdge({ src: `T-${id}`, dst: id, kind: "proves" });
  await s.addNode({ id: `I-${id}`, graph: "exploration", kind: "intent", title: `intent ${id}` });
  await s.addEdge({ src: `I-${id}`, dst: id, kind: "spawns" });
}
const evidence = (s: GraphStore, id: string, checkType: "integration" | "mutation", passed: boolean, at: Date) =>
  s.recordEvidence({ testNode: `T-${id}`, checkType, passed, runAt: at });
const claim = (s: GraphStore, id: string, intent: string, reportedSuccess: boolean, at: Date) =>
  s.recordClaim({ id, intentId: intent, workerId: "w", claimedAt: at, leaseUntil: at }).then(() => s.releaseClaim(id, { releasedAt: at, reportedSuccess }));
const run = (s: GraphStore, runId: string, costUsd: number, calls: number, at: Date) =>
  s.recordRun({ runId, startedAt: at, endedAt: at, endedBy: "frontier-empty", usage: { calls, tokens: 0, costUsd }, caps: CAPS });

/** The kit's scenario 4, over a 30-day window. */
async function fixture(store: GraphStore = new MemoryGraphStore()) {
  await job(store, "J1", 10);
  await job(store, "J2", 5);
  await evidence(store, "J1", "integration", true, hoursAgo(3));
  await evidence(store, "J1", "mutation", true, hoursAgo(2));
  await evidence(store, "J2", "integration", true, hoursAgo(0));
  await evidence(store, "J2", "mutation", false, hoursAgo(0));
  await claim(store, "C1", "I-J1", true, hoursAgo(4));
  await claim(store, "C2", "I-J2", true, hoursAgo(1));
  await claim(store, "C3", "I-J2", false, hoursAgo(1));
  await claim(store, "C-old", "I-J2", true, daysAgo(40));
  await run(store, "run-1", 3.0, 30, hoursAgo(6));
  await run(store, "run-2", 1.0, 10, hoursAgo(1));
  await run(store, "run-old", 99.0, 999, daysAgo(31));
  return store;
}

const value = (o: Outcomes, key: string) => o.values.find((v) => v.outcome === key)?.value;

// The PRD-005 test for J-502: on fixture records, each value matches a known answer.
test("on the fixture records, each outcome matches its known answer", async () => {
  const o = await computeOutcomes(await fixture(), REQ, NOW);
  assert.deepEqual(o.periodStart, daysAgo(30));
  assert.deepEqual(o.periodEnd, NOW);
  assert.equal(value(o, "WO1"), 8.0, "J1: created 10 hours ago, proven 2 hours ago");
  assert.equal(value(o, "WO2"), 0.23, "one job in 30 days is 0.23 per week");
  assert.equal(value(o, "WO4"), 0.5, "of two success reports in the window, one was proven");
  assert.equal(value(o, "WO5-cost"), 4.0, "4.00 spent in the window over one proven job");
  assert.equal(value(o, "WO5-calls"), 40.0, "40 model calls in the window over one proven job");
});

test("the median lead time is the middle value, and the mean of the two middle values for an even count", async () => {
  const s = await fixture();
  await job(s, "J3", 3);
  await evidence(s, "J3", "integration", true, hoursAgo(1));
  await evidence(s, "J3", "mutation", true, hoursAgo(1));
  assert.equal(value(await computeOutcomes(s, REQ, NOW), "WO1"), 5.0, "leads of 8 and 2 hours");
  await job(s, "J4", 6);
  await evidence(s, "J4", "integration", true, hoursAgo(2));
  await evidence(s, "J4", "mutation", true, hoursAgo(2));
  assert.equal(value(await computeOutcomes(s, REQ, NOW), "WO1"), 4.0, "leads of 8, 2 and 4 hours");
});

test("a job proven before the window does not count in it", async () => {
  const s = await fixture();
  await job(s, "J-early", 24 * 50);
  await evidence(s, "J-early", "integration", true, daysAgo(45));
  await evidence(s, "J-early", "mutation", true, daysAgo(45));
  const o = await computeOutcomes(s, REQ, NOW);
  assert.equal(value(o, "WO2"), 0.23);
  assert.equal(value(o, "WO5-cost"), 4.0);
});

test("with nothing proven, rates over proven jobs have no value and throughput is zero", async () => {
  const s = new MemoryGraphStore();
  await job(s, "J1", 10);
  await run(s, "run-1", 2.0, 5, hoursAgo(1));
  const o = await computeOutcomes(s, REQ, NOW);
  assert.equal(value(o, "WO1"), null);
  assert.equal(value(o, "WO2"), 0);
  assert.equal(value(o, "WO4"), null, "no claim reported success");
  assert.equal(value(o, "WO5-cost"), null);
  assert.equal(value(o, "WO5-calls"), null);
});

test("each run records its outcomes in state/outcomes.jsonl and prints them in its summary", async () => {
  const dir = mkdtempSync(join(tmpdir(), "j502-"));
  const s = await fixture(await FileGraphStore.open(dir));
  const o = await computeOutcomes(s, REQ, NOW);
  await recordOutcomes(s, o);
  const [saved] = await (await FileGraphStore.open(dir)).listOutcomes();
  assert.deepEqual(saved?.values, o.values);
  assert.ok(saved?.computedAt instanceof Date);
  const summary = runSummary(o);
  for (const line of ["WO1", "8.0", "WO2", "0.23", "WO4", "0.500", "WO5", "4.00", "40.0"]) assert.ok(summary.includes(line), line);
});
