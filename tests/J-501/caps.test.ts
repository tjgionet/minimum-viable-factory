// J-501: Runs stop at their caps and resume (PRD-005, ADR-0012 rule 6, kit E7).
// Each run is capped on model calls, tokens, cost, and time, all set by repository variables. A model call starts
// only if no cap is reached. At a cap the run stops, records which cap and the intent it was on, and changes nothing
// else, so the frontier is intact and the next run continues from it.
// The model here is a fixture: no test calls a real model.
// Locked once merged: an implementation pull request may not change it (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MemoryGraphStore } from "../../src/store/memory.ts";
import { FileGraphStore } from "../../src/store/file.ts";
import type { GraphStore } from "../../src/store/graph-store.ts";
import { capsFromEnv, frontierIntents, runLoop, type Model, type RunCaps, type Work } from "../../src/run/run.ts";

const START = new Date("2026-06-01T12:00:00Z");
const ROOMY: RunCaps = { calls: 100, tokens: 1_000_000, costUsd: 100, deadline: new Date("2026-06-01T13:00:00Z") };

/** Two jobs, each with one intent and one test; intent A needs three model calls, intent B one. */
async function fixture(store: GraphStore = new MemoryGraphStore()) {
  for (const x of ["A", "B"]) {
    await store.addNode({ id: `J-${x}`, graph: "prd", kind: "job", title: `job ${x}` });
    await store.addNode({ id: `I-${x}`, graph: "exploration", kind: "intent", title: `intent ${x}` });
    await store.addNode({ id: `T-${x}`, graph: "exploration", kind: "test", title: `test ${x}` });
    await store.addEdge({ src: `I-${x}`, dst: `J-${x}`, kind: "spawns" });
    await store.addEdge({ src: `T-${x}`, dst: `J-${x}`, kind: "proves" });
  }
  return store;
}

function fakeModel(usage = { tokens: 1000, costUsd: 0.01 }) {
  const calls: string[] = [];
  const model: Model = async (request) => {
    calls.push(request.intentId);
    return { output: "ok", ...usage };
  };
  return { model, calls };
}

/** Work that makes the intent's calls, then records passing evidence, which proves the job. */
const NEEDED: Record<string, number> = { "I-A": 3, "I-B": 1 };
const work: Work = async (intentId, call, store) => {
  for (let i = 0; i < NEEDED[intentId]!; i++) await call({ intentId, prompt: `step ${i}` });
  const x = intentId.slice(2);
  await store.recordEvidence({ testNode: `T-${x}`, checkType: "integration", passed: true, runAt: START });
};

const opts = (store: GraphStore, model: Model, caps: RunCaps, runId: string, clock = () => START) =>
  ({ store, runId, caps, model, work, requiredChecks: ["integration" as const], now: clock });

// The PRD-005 test for J-501.
test("a run with a cap of two calls stops after two, and the next run dispatches the same intent", async () => {
  const store = await fixture();
  const first = fakeModel();
  const r1 = await runLoop(opts(store, first.model, { ...ROOMY, calls: 2 }, "run-1"));
  assert.deepEqual(first.calls, ["I-A", "I-A"], "exactly two calls, both for intent A");
  assert.equal(r1.endedBy, "cap");
  assert.equal(r1.cap, "calls");
  assert.equal(r1.intentId, "I-A");
  assert.deepEqual(await frontierIntents(store, ["integration"], START), ["I-A", "I-B"], "the frontier is intact");

  const second = fakeModel();
  const r2 = await runLoop(opts(store, second.model, ROOMY, "run-2"));
  assert.equal(second.calls[0], "I-A", "the next run dispatches the same intent first");
  assert.equal(r2.endedBy, "frontier-empty");
  assert.deepEqual(await frontierIntents(store, ["integration"], START), []);
});

test("the run records which cap stopped it, with its usage, and the next run can read it", async () => {
  const store = await fixture();
  await runLoop(opts(store, fakeModel().model, { ...ROOMY, calls: 2 }, "run-1"));
  const [record, ...rest] = await store.listRuns();
  assert.equal(rest.length, 0);
  assert.equal(record?.runId, "run-1");
  assert.equal(record?.endedBy, "cap");
  assert.equal(record?.cap, "calls");
  assert.equal(record?.intentId, "I-A");
  assert.deepEqual(record?.usage, { calls: 2, tokens: 2000, costUsd: 0.02 });
  assert.deepEqual(record?.caps, { ...ROOMY, calls: 2 });
});

test("each cap stops the run before the next call: tokens, cost, and the deadline", async () => {
  for (const [cap, caps, model, clock] of [
    ["tokens", { ...ROOMY, tokens: 1500 }, fakeModel({ tokens: 1000, costUsd: 0 }), () => START],
    ["cost", { ...ROOMY, costUsd: 0.015 }, fakeModel({ tokens: 1, costUsd: 0.01 }), () => START],
    ["deadline", { ...ROOMY, deadline: START }, fakeModel(), () => START],
  ] as const) {
    const store = await fixture();
    const r = await runLoop(opts(store, model.model, caps, `run-${cap}`, clock));
    assert.equal(r.endedBy, "cap", cap);
    assert.equal(r.cap, cap);
    assert.equal(model.calls.length, cap === "deadline" ? 0 : 2, `${cap}: calls made before the cap`);
    assert.deepEqual(await frontierIntents(store, ["integration"], START), ["I-A", "I-B"], `${cap}: frontier intact`);
  }
});

test("a call over the cap never starts, even when the work keeps asking", async () => {
  const store = await fixture();
  const { model, calls } = fakeModel();
  const stubborn: Work = async (intentId, call) => {
    for (let i = 0; i < 10; i++) {
      try { await call({ intentId, prompt: "again" }); } catch { /* the work ignores the stop */ }
    }
  };
  const r = await runLoop({ ...opts(store, model, { ...ROOMY, calls: 2 }, "run-1"), work: stubborn });
  assert.equal(calls.length, 2);
  assert.equal(r.endedBy, "cap");
});

test("work that never proves its job does not loop: each intent is dispatched once per run", async () => {
  const store = await fixture();
  const { model, calls } = fakeModel();
  const idle: Work = async (intentId, call) => { await call({ intentId, prompt: "try" }); };
  const r = await runLoop({ ...opts(store, model, ROOMY, "run-1"), work: idle });
  assert.equal(r.endedBy, "no-progress");
  assert.deepEqual(calls, ["I-A", "I-B"]);
  assert.deepEqual(await frontierIntents(store, ["integration"], START), ["I-A", "I-B"]);
});

test("a run with nothing on the frontier ends without calling the model", async () => {
  const store = new MemoryGraphStore();
  const { model, calls } = fakeModel();
  const r = await runLoop(opts(store, model, ROOMY, "run-1"));
  assert.equal(r.endedBy, "frontier-empty");
  assert.deepEqual(calls, []);
});

test("the frontier is the open intents spawned for jobs not yet proven, in the order they were created", async () => {
  const store = await fixture();
  assert.deepEqual(await frontierIntents(store, ["integration"], START), ["I-A", "I-B"]);
  await store.recordEvidence({ testNode: "T-A", checkType: "integration", passed: true, runAt: START });
  assert.deepEqual(await frontierIntents(store, ["integration"], START), ["I-B"]);
  await store.setStatus("I-B", "superseded");
  assert.deepEqual(await frontierIntents(store, ["integration"], START), []);
});

test("caps come from repository variables, and a run refuses to start without all four", () => {
  const env = { FACTORY_CAP_CALLS: "40", FACTORY_CAP_TOKENS: "2000000", FACTORY_CAP_COST_USD: "5", FACTORY_CAP_MINUTES: "50" };
  assert.deepEqual(capsFromEnv(env, START), { calls: 40, tokens: 2_000_000, costUsd: 5, deadline: new Date("2026-06-01T12:50:00Z") });
  for (const name of Object.keys(env)) {
    const missing = { ...env } as Record<string, string | undefined>;
    delete missing[name];
    assert.throws(() => capsFromEnv(missing, START), new RegExp(name));
    assert.throws(() => capsFromEnv({ ...env, [name]: "lots" }, START), new RegExp(name));
    assert.throws(() => capsFromEnv({ ...env, [name]: "0" }, START), new RegExp(name));
    assert.throws(() => capsFromEnv({ ...env, [name]: "-1" }, START), new RegExp(name));
  }
});

test("run records persist in state/", async () => {
  const dir = mkdtempSync(join(tmpdir(), "j501-"));
  const store = await fixture(await FileGraphStore.open(dir));
  await runLoop(opts(store, fakeModel().model, { ...ROOMY, calls: 2 }, "run-1"));
  const [record] = await (await FileGraphStore.open(dir)).listRuns();
  assert.equal(record?.cap, "calls");
  assert.ok(record?.startedAt instanceof Date && record.caps.deadline instanceof Date);
});
