// J-258 (kit WO3, WO4, WO6 and E4; ADR-0047, ADR-0049): the measures that were missing, from a product's records, with known answers.
// Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { MemoryGraphStore } from "../../src/store/memory.ts";
import { recordDelivery } from "../../src/store/deliveries.ts";
import { recordRefusedAttempt } from "../../src/store/attempts.ts";
import { measureLines, measuresNow, trustMeasures } from "../../src/measure/trust.ts";
import { renderStatus, statusFromRecords } from "../../src/console/status.ts";

const NOW = new Date("2026-12-30T12:00:00Z"), IN = new Date("2026-12-20T12:00:00Z"), BEFORE = new Date("2026-11-01T12:00:00Z");
const START = new Date("2026-11-30T12:00:00Z"), CHECKS = ["integration"] as const;
const run = (n: number) => `https://github.com/acme/widget/actions/runs/${n}`;

/** Four jobs: J-1, J-2 and J-3 delivered in the period (J-3 failed since), J-4 delivered before it. */
async function records() {
  const s = new MemoryGraphStore();
  for (const n of [1, 2, 3, 4]) {
    await s.addNode({ id: `J-${n}`, graph: "prd", kind: "job", title: `Job ${n}` });
    await s.addNode({ id: `T-${n}`, graph: "exploration", kind: "test" });
    await s.addEdge({ src: `T-${n}`, dst: `J-${n}`, kind: "proves" });
    await s.recordEvidence({ testNode: `T-${n}`, checkType: "integration", passed: true, runAt: n === 4 ? BEFORE : IN, runLink: run(n) });
    await recordDelivery(s, { job: `J-${n}`, pr: `https://github.com/acme/widget/pull/${n}`, stage: "implementation", mergedAt: n === 4 ? BEFORE : IN });
  }
  await s.recordEvidence({ testNode: "T-3", checkType: "integration", passed: false, runAt: new Date("2026-12-21T12:00:00Z"), runLink: run(9) });
  await s.addNode({ id: "R-1", graph: "exploration", kind: "regression-finding", payload: { job: "J-3", runLink: run(9) } });
  return s;
}
const at = (d: Date) => ({ at: d.toISOString() });

test("[J-258#1] what broke, what held, the owner's answers and the facts used, each for the jobs delivered in the period", async () => {
  const s = await records();
  const refuse = (job: string, when: Date, stage?: "tests") => recordRefusedAttempt(s, { job, reason: "check_failed", detail: "x", at: when, ...(stage ? { stage } : {}) });
  await refuse("J-1", IN); await refuse("J-2", IN); await refuse("J-2", BEFORE); await refuse("J-3", IN, "tests");
  for (const [i, [kind, when]] of ([["send-back", IN], ["advice", IN], ["challenge-dismissal", IN], ["design-finding-dismissal", IN], ["send-back", BEFORE], ["challenge-resolution", IN]] as const).entries()) {
    await s.addNode({ id: `A-${i}`, graph: "exploration", kind, payload: { by: "owner", ...at(when) } });
  }
  await s.addNode({ id: "F-1", graph: "exploration", kind: "fact", payload: {} });
  for (const j of ["J-2", "J-4"]) await s.addEdge({ src: j, dst: "F-1", kind: "uses" });
  assert.deepEqual(await trustMeasures(s, CHECKS, START, NOW), {
    broke: 1, brokePer100: 33.3,
    // Three merged and two refused; J-3 does not hold now. Refused tests are no claim that code is done.
    handedOver: 5, held: 2, claimAccuracy: 0.4,
    answers: 4, answersPerDelivered: 1.3, factReuse: 0.333,
  });
});

test("[J-258#2] what broke before the period is not counted, and what has no known time is", async () => {
  const s = await records();
  await s.recordEvidence({ testNode: "T-4", checkType: "integration", passed: false, runAt: BEFORE, runLink: run(20) });
  await s.addNode({ id: "R-2", graph: "exploration", kind: "regression-finding", payload: { job: "J-4", runLink: run(20) } });
  assert.equal((await trustMeasures(s, CHECKS, START, NOW)).broke, 1);
  await s.addNode({ id: "R-3", graph: "exploration", kind: "regression-finding", payload: { job: "J-4", runLink: run(21) } });
  assert.equal((await trustMeasures(s, CHECKS, START, NOW)).broke, 2);
});

test("[J-258#3] a job whose every rule was replaced since is not counted for or against", async () => {
  const s = await records();
  for (const [id, more] of [["J-3#1", {}], ["J-1#1", { replaces: ["J-3#1"] }]] as const) await s.addNode({ id, graph: "prd", kind: "criterion", title: id, payload: { job: id.slice(0, 3), text: id, ...more } });
  const before = await trustMeasures(s, CHECKS, START, NOW);
  await s.addEdge({ src: "J-3", dst: "J-3#1", kind: "pursues" });
  await s.addEdge({ src: "J-1#1", dst: "J-3#1", kind: "supersedes" });
  const after = await trustMeasures(s, CHECKS, START, NOW);
  assert.deepEqual([before.handedOver, after.handedOver], [3, 2]);
});

test("[J-258#4] with nothing to divide by there is no value, never a zero", async () => {
  const m = await measuresNow(new MemoryGraphStore(), CHECKS, NOW);
  assert.deepEqual([m.brokePer100, m.claimAccuracy, m.answersPerDelivered, m.factReuse, m.leadTimeHours, m.costPerDelivered], [null, null, null, null, null, null]);
  for (const id of ["WO1", "WO3", "WO4", "WO5", "WO6", "E4"]) assert.equal(measureLines(m).find((l) => l.id === id)!.value, "no value yet", id);
});

test("[J-258#5] the console shows every measure of a project, and says that minutes are not measured", async () => {
  const line = (o: unknown) => JSON.stringify(o) + "\n";
  const files: Record<string, string> = {
    "nodes.jsonl": line({ op: "node", node: { id: "J-1", graph: "prd", kind: "job", title: "One" } }) + line({ op: "node", node: { id: "W", graph: "exploration", kind: "agent-work", payload: { role: "product-owner", jobs: ["J-1"], at: "2026-12-20T00:00:00.000Z" } } }) +
      line({ op: "node", node: { id: "D", graph: "exploration", kind: "delivery", payload: { job: "J-1", final: true, mergedAt: IN.toISOString() } } }),
  };
  const s = await statusFromRecords({ stateFile: async (f) => files[f], actionsRuns: async () => [] }, { repository: "acme/widget", requiredChecks: [...CHECKS], now: NOW });
  assert.equal(s.measures.leadTimeHours, 12);
  const html = renderStatus(s);
  assert.deepEqual([...html.matchAll(/data-measure="([^"]+)"/g)].map((m) => m[1]), ["WO1", "WO2", "WO3", "WO4", "WO5", "WO6", "E4"]);
  assert.match(html, /12 hours/);
  assert.match(html, /your minutes are not measured/);
});
