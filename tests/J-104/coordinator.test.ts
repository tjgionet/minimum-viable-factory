// J-104: The coordinator chooses the next intent by code (PRD-001; kit SPEC sections 3 and 5).
// The frontier is the unproven jobs whose `requires` are all proven, with no open challenge, and under their attempt
// limit. It is ranked by `requires` depth, then priority, then id, and the top job is dispatched as one intent. The
// worker's brief is assembled by code, has a size cap, and leaves out facts that are stale or superseded.
// Locked once merged: an implementation pull request may not change it (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MemoryGraphStore } from "../../src/store/memory.ts";
import { buildBrief, dispatchNext, frontierJobs, gitChangedSince } from "../../src/coordinator/coordinator.ts";

const NOW = new Date("2026-06-01T12:00:00Z");
const REQ = ["integration"] as const;

async function job(s: MemoryGraphStore, id: string, priority: number, payload: Record<string, unknown> = {}) {
  await s.addNode({ id, graph: "prd", kind: "job", title: `job ${id}`, payload: { priority, ...payload } });
}

/**
 * J1 (p2), J2 requires J1 (p1), J3 (p1), J4 requires J3 (p1), J5 proven, J6 challenged, J7 six failed attempts,
 * J8 requires J5 (p3).
 */
async function fixture() {
  const s = new MemoryGraphStore();
  await job(s, "J1", 2);
  await job(s, "J2", 1);
  await job(s, "J3", 1);
  await job(s, "J4", 1);
  await job(s, "J5", 1);
  await job(s, "J6", 1);
  await job(s, "J7", 1);
  await job(s, "J8", 3);
  for (const [src, dst] of [["J2", "J1"], ["J4", "J3"], ["J8", "J5"]]) await s.addEdge({ src: src!, dst: dst!, kind: "requires" });
  for (const id of ["J1", "J2", "J3", "J4", "J5", "J6", "J7", "J8"]) {
    await s.addNode({ id: `T-${id}`, graph: "exploration", kind: "test", title: `test ${id}` });
    await s.addEdge({ src: `T-${id}`, dst: id, kind: "proves" });
  }
  await s.recordEvidence({ testNode: "T-J5", checkType: "integration", passed: true, runAt: NOW });
  await s.addNode({ id: "F-challenge", graph: "exploration", kind: "finding", title: "criteria miss a failure path" });
  await s.addEdge({ src: "F-challenge", dst: "J6", kind: "challenges" });
  for (const n of [1, 2, 3, 4, 5, 6]) {
    await s.addNode({ id: `I-J7-${n}`, graph: "exploration", kind: "intent", title: `attempt ${n}`, status: "failed" });
    await s.addEdge({ src: `I-J7-${n}`, dst: "J7", kind: "spawns" });
  }
  return s;
}

const prove = (s: MemoryGraphStore, id: string) =>
  s.recordEvidence({ testNode: `T-${id}`, checkType: "integration", passed: true, runAt: NOW });

// The PRD-001 test for J-104, part one: the frontier and the chosen intent match known answers.
test("on the fixture graph the frontier is J3, J1, J8, and J3 is dispatched", async () => {
  const s = await fixture();
  assert.deepEqual(await frontierJobs(s, REQ, NOW), ["J3", "J1", "J8"]);
  const d = await dispatchNext(s, REQ, NOW);
  assert.equal(d?.jobId, "J3");
  const intent = await s.getNode(d!.intentId);
  assert.equal(intent?.kind, "intent");
  assert.equal(intent?.status, "open");
  assert.deepEqual(await s.listEdges({ kind: "spawns", src: d!.intentId }), [{ src: d!.intentId, dst: "J3", kind: "spawns" }]);
});

test("once J3 is proven the frontier is J1, J4, J8; once J1 is too, J2 joins", async () => {
  const s = await fixture();
  await prove(s, "J3");
  assert.deepEqual(await frontierJobs(s, REQ, NOW), ["J1", "J4", "J8"]);
  await prove(s, "J1");
  assert.deepEqual(await frontierJobs(s, REQ, NOW), ["J2", "J4", "J8"]);
});

test("dispatching again reuses the job's open intent instead of creating another", async () => {
  const s = await fixture();
  const a = await dispatchNext(s, REQ, NOW);
  const b = await dispatchNext(s, REQ, NOW);
  assert.deepEqual(a, b);
  assert.equal((await s.listEdges({ kind: "spawns", dst: "J3" })).length, 1);
});

test("a job leaves the frontier when challenged, and returns when the challenge is resolved", async () => {
  const s = await fixture();
  await s.setStatus("F-challenge", "superseded");
  assert.deepEqual(await frontierJobs(s, REQ, NOW), ["J3", "J6", "J1", "J8"], "J6 ties J3 on depth and priority; the id breaks the tie");
});

test("a job with six failed attempts is off the frontier; five is not enough", async () => {
  const s = await fixture();
  await s.setStatus("I-J7-6", "superseded");
  assert.ok((await frontierJobs(s, REQ, NOW)).includes("J7"));
});

test("nothing to dispatch when the frontier is empty", async () => {
  const s = new MemoryGraphStore();
  assert.deepEqual(await frontierJobs(s, REQ, NOW), []);
  assert.equal(await dispatchNext(s, REQ, NOW), undefined);
});

test("a requires cycle keeps every job in it off the frontier instead of hanging", async () => {
  const s = new MemoryGraphStore();
  await job(s, "A", 1);
  await job(s, "B", 1);
  await job(s, "C", 1);
  await s.addEdge({ src: "A", dst: "B", kind: "requires" });
  await s.addEdge({ src: "B", dst: "A", kind: "requires" });
  assert.deepEqual(await frontierJobs(s, REQ, NOW), ["C"]);
});

// A git repository where src/a.ts is unchanged since the facts' commit and src/b.ts changed after it.
function repo(): { cwd: string; base: string } {
  const cwd = mkdtempSync(join(tmpdir(), "j104-"));
  const git = (...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", ...a], { cwd, encoding: "utf8" }).trim();
  git("init", "-q");
  mkdirSync(join(cwd, "src"));
  writeFileSync(join(cwd, "src", "a.ts"), "a1\n");
  writeFileSync(join(cwd, "src", "b.ts"), "b1\n");
  git("add", "-A");
  git("commit", "-q", "-m", "base");
  const base = git("rev-parse", "HEAD");
  writeFileSync(join(cwd, "src", "b.ts"), "b2\n");
  git("commit", "-qam", "change b");
  return { cwd, base };
}

async function briefFixture() {
  const s = await fixture();
  const { cwd, base } = repo();
  await s.addAnchor("J3", "src/a.ts");
  await s.addAnchor("J3", "src/b.ts");
  await s.addNode({ id: "ADR-0005", graph: "adr", kind: "decision", title: "Tests are locked by path" });
  await s.addEdge({ src: "ADR-0005", dst: "J3", kind: "constrains" });
  await s.addNode({ id: "H-1", graph: "exploration", kind: "hint", title: "Use the existing parser", payload: { statement: "Use the existing parser." } });
  await s.addAnchor("H-1", "src/a.ts");
  const fact = async (id: string, anchor: string, commit: string, status: "open" | "superseded" = "open") => {
    await s.addNode({ id, graph: "exploration", kind: "fact", title: id, status, payload: { statement: `${id} statement`, commit } });
    await s.addAnchor(id, anchor);
  };
  await fact("F-fresh", "src/a.ts", base);
  await fact("F-stale", "src/b.ts", base);
  await fact("F-superseded", "src/a.ts", base, "superseded");
  await fact("F-elsewhere", "src/z.ts", base);
  const d = await dispatchNext(s, REQ, NOW);
  return { s, cwd, intentId: d!.intentId };
}

// The PRD-001 test for J-104, part two: a stale fact is not in the brief.
test("the brief holds the intent, criteria, anchors, constraints, hints, and only fresh facts on its anchors", async () => {
  const { s, cwd, intentId } = await briefFixture();
  const brief = await buildBrief(s, intentId, { changedSince: gitChangedSince(cwd), capChars: 10_000 });
  assert.equal(brief.intentId, intentId);
  assert.equal(brief.jobId, "J3");
  assert.deepEqual([...brief.anchors].sort(), ["src/a.ts", "src/b.ts"]);
  assert.deepEqual(brief.constraints.map((c) => c.id), ["ADR-0005"]);
  assert.deepEqual(brief.hints.map((h) => h.id), ["H-1"]);
  assert.deepEqual(brief.facts.map((f) => f.id), ["F-fresh"], "not stale, not superseded, not on another anchor");
  assert.equal(brief.omitted, 0);
});

test("the job's acceptance criteria are in the brief", async () => {
  const { s, cwd } = await briefFixture();
  await job(s, "J10", 0, { criteria: ["prints 5400 for 1h30m", "exits 2 on bad input"] });
  const d = await dispatchNext(s, REQ, NOW);
  assert.equal(d?.jobId, "J10");
  const brief = await buildBrief(s, d!.intentId, { changedSince: gitChangedSince(cwd), capChars: 10_000 });
  assert.deepEqual(brief.criteria, ["prints 5400 for 1h30m", "exits 2 on bad input"]);
});

test("the size cap drops facts and hints first; criteria and constraints are always kept", async () => {
  const { s, cwd, intentId } = await briefFixture();
  const brief = await buildBrief(s, intentId, { changedSince: gitChangedSince(cwd), capChars: 10 });
  assert.deepEqual(brief.constraints.map((c) => c.id), ["ADR-0005"]);
  assert.deepEqual(brief.facts, []);
  assert.deepEqual(brief.hints, []);
  assert.equal(brief.omitted, 2);
});

test("gitChangedSince reads git: a file changed after the commit is changed; one untouched is not; an unknown commit counts as changed", () => {
  const { cwd, base } = repo();
  const changed = gitChangedSince(cwd);
  assert.equal(changed(base, "src/b.ts"), true);
  assert.equal(changed(base, "src/a.ts"), false);
  assert.equal(changed("0".repeat(40), "src/a.ts"), true);
});
