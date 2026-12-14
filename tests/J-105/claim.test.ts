// J-105: One intent fits one claim (PRD-001; kit SPEC section 4, E3).
// A worker claims one intent and works within the claim's turn cap. If it cannot finish, it returns what it learned
// as facts; the gate records them, the claim is released as unsuccessful, and the coordinator asks the product
// owner to split the job with a split request that challenges it, so the job leaves the frontier until it is split.
// Nothing partial goes on: a capped worker's patch is never returned for the gate to apply.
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
import { frontierJobs } from "../../src/coordinator/coordinator.ts";
import { liveClaims, runClaim, type ClaimWork } from "../../src/run/claim.ts";
import type { Model } from "../../src/run/run.ts";

const NOW = new Date("2026-06-01T12:00:00Z");
const COMMIT = "0123456789abcdef0123456789abcdef01234567";

async function fixture(store: GraphStore = new MemoryGraphStore()) {
  await store.addNode({ id: "J-1", graph: "prd", kind: "job", title: "Export everything" });
  await store.addNode({ id: "I-1", graph: "exploration", kind: "intent", title: "build export" });
  await store.addEdge({ src: "I-1", dst: "J-1", kind: "spawns" });
  return store;
}

const model: Model = async () => ({ output: "ok", tokens: 100, costUsd: 0.001 });

/** A worker that needs `needed` turns; it keeps what it learned and returns it even when it runs out. */
function worker(needed: number): ClaimWork {
  return async (intentId, call) => {
    let done = 0;
    try {
      for (; done < needed; done++) await call({ intentId, prompt: `step ${done}` });
    } catch { /* out of turns: report what was learned */ }
    return {
      patch: `diff --git a/src/export.ts b/src/export.ts\n(${done} of ${needed} steps)\n`,
      facts: [{ statement: `The export needs ${needed} steps; ${done} were done.`, anchors: ["src/export.ts"], commit: COMMIT }],
      reliedOn: [],
      reportedSuccess: done === needed,
    };
  };
}

// The PRD-001 test for J-105.
test("an intent that exceeds the turn cap ends with facts written and a split request, not a partial merge", async () => {
  const s = await fixture();
  const r = await runClaim(s, { intentId: "I-1", workerId: "worker-1", turnCap: 3, model, work: worker(5), brief: [] }, { now: NOW });

  assert.equal(r.outcome, "split");
  assert.equal(r.patch, undefined, "no partial patch goes on to the gate");
  assert.equal(r.turns, 3);

  const facts = (await s.listEdges({ kind: "yields", src: "I-1" })).map((e) => e.dst);
  assert.equal(facts.length, 1);
  assert.match(String((await s.getNode(facts[0]!))?.payload?.["statement"]), /3 were done/);

  const [claim, ...others] = await s.listClaims();
  assert.equal(others.length, 0);
  assert.equal(claim?.intentId, "I-1");
  assert.deepEqual(claim?.releasedAt, NOW);
  assert.equal(claim?.reportedSuccess, false);

  const challenges = await s.listEdges({ kind: "challenges", dst: "J-1" });
  assert.equal(challenges.length, 1);
  const request = await s.getNode(challenges[0]!.src);
  assert.equal(request?.kind, "finding");
  assert.equal(request?.status, "open");
  assert.equal(request?.payload?.["request"], "split");
  assert.equal(request?.payload?.["intentId"], "I-1");
  assert.deepEqual(await frontierJobs(s, ["integration"], NOW), [], "the job waits for its split");
});

test("an intent that fits its claim returns its patch, records its facts, and asks for no split", async () => {
  const s = await fixture();
  const r = await runClaim(s, { intentId: "I-1", workerId: "worker-1", turnCap: 3, model, work: worker(2), brief: [] }, { now: NOW });
  assert.equal(r.outcome, "finished");
  assert.match(r.patch ?? "", /2 of 2 steps/);
  assert.equal(r.turns, 2);
  assert.equal((await s.listEdges({ kind: "yields", src: "I-1" })).length, 1);
  assert.equal((await s.listClaims())[0]?.reportedSuccess, true);
  assert.deepEqual(await s.listEdges({ kind: "challenges" }), []);
});

test("a claim is live from the time it is made until it is released or its lease runs out", async () => {
  const s = await fixture();
  let during: string[] = [];
  const watching: ClaimWork = async (intentId, call) => {
    during = (await liveClaims(s, NOW)).map((c) => c.intentId);
    await call({ intentId, prompt: "one" });
    return { facts: [], reliedOn: [], reportedSuccess: true };
  };
  await runClaim(s, { intentId: "I-1", workerId: "worker-1", turnCap: 3, model, work: watching, brief: [] }, { now: NOW, leaseMinutes: 30 });
  assert.deepEqual(during, ["I-1"], "live while the worker works");
  assert.deepEqual(await liveClaims(s, NOW), [], "released after");
});

test("a second claim on an intent with a live claim is refused", async () => {
  const s = await fixture();
  let inner: Promise<unknown> | undefined;
  const nested: ClaimWork = async (intentId) => {
    inner = runClaim(s, { intentId, workerId: "worker-2", turnCap: 3, model, work: worker(1), brief: [] }, { now: NOW });
    await assert.rejects(inner, /live claim/);
    return { facts: [], reliedOn: [], reportedSuccess: true };
  };
  await runClaim(s, { intentId: "I-1", workerId: "worker-1", turnCap: 3, model, work: nested, brief: [] }, { now: NOW });
  assert.ok(inner);
  assert.equal((await s.listClaims()).length, 1);
});

test("a worker that throws still has its claim released, unsuccessful, and asks for no split", async () => {
  const s = await fixture();
  const broken: ClaimWork = async () => { throw new Error("the worker crashed"); };
  const r = await runClaim(s, { intentId: "I-1", workerId: "worker-1", turnCap: 3, model, work: broken, brief: [] }, { now: NOW });
  assert.equal(r.outcome, "failed");
  assert.equal(r.patch, undefined);
  const [claim] = await s.listClaims();
  assert.deepEqual(claim?.releasedAt, NOW);
  assert.equal(claim?.reportedSuccess, false);
  assert.deepEqual(await s.listEdges({ kind: "challenges" }), []);
});

test("claims persist in state/", async () => {
  const dir = mkdtempSync(join(tmpdir(), "j105-"));
  const s = await fixture(await FileGraphStore.open(dir));
  await runClaim(s, { intentId: "I-1", workerId: "worker-1", turnCap: 3, model, work: worker(5), brief: [] }, { now: NOW });
  const [claim] = await (await FileGraphStore.open(dir)).listClaims();
  assert.ok(claim?.claimedAt instanceof Date && claim.releasedAt instanceof Date);
  assert.equal(claim?.reportedSuccess, false);
});
