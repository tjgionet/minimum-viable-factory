// J-201: The proof query decides proven (PRD-002, kit SPEC section 7).
// The GraphStore contract suite. Every store the factory uses must pass it: a store is registered by calling
// graphStoreContract() from a *.test.ts file with a function that opens a new, empty store.
// The proof cases are the kit's known answers for proven_job_ids (machines-that-learn kit/tests/schema_tests.sql,
// scenarios 1, 2, 5 and 6), ported case by case, plus the cases the kit's query decides but its samples do not show.
// Locked once merged: an implementation pull request may not change it (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import type { CheckType, GraphStore } from "../../src/store/graph-store.ts";
import { provenJobIds } from "../../src/proof/proven.ts";

/** The kit's sample ids: 00000000-0000-0000-0000-0000000000NN. */
export function id(n: number): string {
  return `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
}

const NOW = new Date("2026-06-01T12:00:00Z");
const at = (minutesFromNow: number) => new Date(NOW.getTime() + minutesFromNow * 60_000);
const DAY = 24 * 60;

async function proven(store: GraphStore, checks: CheckType[], now: Date = NOW): Promise<string[]> {
  return [...(await provenJobIds(store, checks, now))].sort();
}

async function job(store: GraphStore, n: number, title: string) {
  await store.addNode({ id: id(n), graph: "prd", kind: "job", title });
}
async function testNode(store: GraphStore, n: number, title: string) {
  await store.addNode({ id: id(n), graph: "exploration", kind: "test", title });
}
async function proves(store: GraphStore, testN: number, jobN: number) {
  await store.addEdge({ src: id(testN), dst: id(jobN), kind: "proves" });
}
async function run(store: GraphStore, testN: number, checkType: CheckType, passed: boolean, runAt: Date = NOW) {
  await store.recordEvidence({ testNode: id(testN), checkType, passed, runAt });
}

export function graphStoreContract(name: string, open: () => GraphStore | Promise<GraphStore>): void {
  const CORE: CheckType[] = ["integration", "mutation", "review"];

  // Kit scenario 1.
  test(`${name}: only the job whose required checks all pass is proven`, async () => {
    const s = await open();
    await job(s, 1, "Export data");
    await job(s, 2, "Import data");
    await testNode(s, 11, "export test");
    await testNode(s, 12, "import test");
    await proves(s, 11, 1);
    await proves(s, 12, 2);
    for (const c of CORE) await run(s, 11, c, true);
    await run(s, 12, "integration", true);
    await run(s, 12, "mutation", false);
    await run(s, 12, "review", true);
    assert.deepEqual(await proven(s, CORE), [id(1)]);
  });

  // Kit scenario 1.
  test(`${name}: an open challenge blocks proof`, async () => {
    const s = await open();
    await job(s, 1, "Export data");
    await testNode(s, 11, "export test");
    await proves(s, 11, 1);
    for (const c of CORE) await run(s, 11, c, true);
    assert.deepEqual(await proven(s, CORE), [id(1)]);
    await s.addNode({ id: id(41), graph: "exploration", kind: "finding", title: "reviewer: hollow?" });
    await s.addEdge({ src: id(41), dst: id(1), kind: "challenges" });
    assert.deepEqual(await proven(s, CORE), []);
  });

  // The kit's query counts only open findings as challenges (SPEC section 6, V5: resolved by evidence or dismissal).
  test(`${name}: a challenge whose finding is no longer open does not block proof`, async () => {
    const s = await open();
    await job(s, 1, "Export data");
    await testNode(s, 11, "export test");
    await proves(s, 11, 1);
    for (const c of CORE) await run(s, 11, c, true);
    await s.addNode({ id: id(41), graph: "exploration", kind: "finding", title: "reviewer: hollow?" });
    await s.addEdge({ src: id(41), dst: id(1), kind: "challenges" });
    assert.deepEqual(await proven(s, CORE), []);
    await s.setStatus(id(41), "superseded");
    assert.deepEqual(await proven(s, CORE), [id(1)]);
  });

  // Kit scenario 2.
  test(`${name}: every check type counts toward proof, and a job with no evidence is not proven`, async () => {
    const s = await open();
    const ALL: CheckType[] = ["integration", "reproduction", "static", "mutation", "review"];
    await job(s, 1, "Export data");
    await job(s, 2, "Import data");
    await job(s, 3, "Unrelated job");
    await testNode(s, 11, "export test");
    await testNode(s, 12, "import test");
    await proves(s, 11, 1);
    await proves(s, 12, 2);
    for (const c of ALL) await run(s, 11, c, true);
    assert.deepEqual(await proven(s, ALL), [id(1)]);
  });

  test(`${name}: a passing check of one type does not stand in for another`, async () => {
    const s = await open();
    await job(s, 1, "Export data");
    await testNode(s, 11, "export test");
    await proves(s, 11, 1);
    await run(s, 11, "integration", true);
    await run(s, 11, "unit", true);
    assert.deepEqual(await proven(s, ["integration", "mutation"]), []);
    assert.deepEqual(await proven(s, ["integration"]), [id(1)]);
  });

  test(`${name}: evidence on a test that proves another job does not count`, async () => {
    const s = await open();
    await job(s, 1, "Export data");
    await job(s, 2, "Import data");
    await testNode(s, 11, "export test");
    await proves(s, 11, 1);
    await run(s, 11, "integration", true);
    assert.deepEqual(await proven(s, ["integration"]), [id(1)]);
  });

  // Kit scenario 5.
  test(`${name}: a failing latest run on any proving test blocks proof, and a newer pass lifts it`, async () => {
    const s = await open();
    await job(s, 1, "Two tests, one failing");
    await testNode(s, 11, "passing test");
    await testNode(s, 12, "failing test");
    await proves(s, 11, 1);
    await proves(s, 12, 1);
    await run(s, 11, "integration", true, at(0));
    await run(s, 12, "integration", true, at(-60));
    await run(s, 12, "integration", false, at(0));
    assert.deepEqual(await proven(s, ["integration"]), []);
    await run(s, 12, "integration", true, at(1));
    assert.deepEqual(await proven(s, ["integration"]), [id(1)]);
  });

  test(`${name}: only the latest run counts, whatever order the runs were recorded in`, async () => {
    const s = await open();
    await job(s, 1, "Export data");
    await testNode(s, 11, "export test");
    await proves(s, 11, 1);
    await run(s, 11, "integration", false, at(10));
    await run(s, 11, "integration", true, at(0));
    assert.deepEqual(await proven(s, ["integration"]), []);
  });

  test(`${name}: the job's status field is a cache and never decides proof`, async () => {
    const s = await open();
    await job(s, 1, "Marked proven, has no evidence");
    await job(s, 2, "Marked failed, has passing evidence");
    await s.setStatus(id(1), "proven");
    await s.setStatus(id(2), "failed");
    await testNode(s, 12, "test");
    await proves(s, 12, 2);
    await run(s, 12, "integration", true);
    assert.deepEqual(await proven(s, ["integration"]), [id(2)]);
  });

  // Kit scenario 6. Attaching requirements is J-601's; here the inherits edges are written by the fixture.
  async function enterprise(s: GraphStore) {
    await job(s, 1, "Take payment");
    await job(s, 2, "Show receipt");
    await s.addNode({ id: id(51), graph: "enterprise", kind: "requirement", title: "No secrets in logs", payload: { applies_to: "all" } });
    await s.addNode({ id: id(52), graph: "enterprise", kind: "requirement", title: "Card data encrypted at rest", payload: { applies_to: "svc/pay" } });
    await testNode(s, 11, "payment works");
    await testNode(s, 12, "receipt works");
    await testNode(s, 13, "payment logs clean");
    await testNode(s, 14, "receipt logs clean");
    await proves(s, 11, 1);
    await proves(s, 12, 2);
    await run(s, 11, "integration", true);
    await run(s, 12, "integration", true);
    await s.addEdge({ src: id(1), dst: id(51), kind: "inherits" });
    await s.addEdge({ src: id(1), dst: id(52), kind: "inherits" });
    await s.addEdge({ src: id(2), dst: id(51), kind: "inherits" });
  }
  async function enforce(s: GraphStore) {
    await proves(s, 13, 1);
    await s.addEdge({ src: id(13), dst: id(51), kind: "enforces" });
    await proves(s, 14, 2);
    await s.addEdge({ src: id(14), dst: id(51), kind: "enforces" });
    await run(s, 13, "integration", true);
    await run(s, 14, "integration", true);
  }

  test(`${name}: product tests alone do not prove a job with inherited requirements`, async () => {
    const s = await open();
    await enterprise(s);
    assert.deepEqual(await proven(s, ["integration"]), []);
  });

  test(`${name}: a job is proven once every inherited requirement has a passing enforcing test`, async () => {
    const s = await open();
    await enterprise(s);
    await enforce(s);
    assert.deepEqual(await proven(s, ["integration"]), [id(2)]);
  });

  test(`${name}: an expired waiver does not count; an active one from the owner does`, async () => {
    const s = await open();
    await enterprise(s);
    await enforce(s);
    const waiver = { jobId: id(1), requirementId: id(52), approvedBy: "secops", reason: "vault migration pending" };
    await s.addWaiver({ ...waiver, expiresAt: at(-DAY) });
    assert.deepEqual(await proven(s, ["integration"]), [id(2)]);
    await s.addWaiver({ ...waiver, expiresAt: at(30 * DAY) });
    assert.deepEqual(await proven(s, ["integration"]), [id(1), id(2)]);
    assert.deepEqual(await proven(s, ["integration"], at(31 * DAY)), [id(2)], "the waiver lapses at its expiry");
  });

  test(`${name}: a failing enforcing test unproves the job`, async () => {
    const s = await open();
    await enterprise(s);
    await enforce(s);
    await s.addWaiver({ jobId: id(1), requirementId: id(52), approvedBy: "secops", reason: "vault migration pending", expiresAt: at(30 * DAY) });
    await run(s, 14, "integration", false, at(1));
    assert.deepEqual(await proven(s, ["integration"]), [id(1)]);
  });

  test(`${name}: an enforcing test counts only for the jobs it proves`, async () => {
    const s = await open();
    await job(s, 1, "Take payment");
    await job(s, 2, "Show receipt");
    await s.addNode({ id: id(51), graph: "enterprise", kind: "requirement", title: "No secrets in logs", payload: { applies_to: "all" } });
    await testNode(s, 11, "payment works");
    await testNode(s, 14, "receipt logs clean");
    await proves(s, 11, 1);
    await proves(s, 14, 2);
    await s.addEdge({ src: id(14), dst: id(51), kind: "enforces" });
    await s.addEdge({ src: id(1), dst: id(51), kind: "inherits" });
    await run(s, 11, "integration", true);
    await run(s, 14, "integration", true);
    assert.deepEqual(await proven(s, ["integration"]), [id(2)]);
  });

  // SPEC section 6, rule 6: a changed requirement is a new version that supersedes the old one.
  test(`${name}: a superseded requirement no longer blocks proof`, async () => {
    const s = await open();
    await enterprise(s);
    await enforce(s);
    assert.deepEqual(await proven(s, ["integration"]), [id(2)]);
    await s.setStatus(id(52), "superseded");
    assert.deepEqual(await proven(s, ["integration"]), [id(1), id(2)]);
  });
}
