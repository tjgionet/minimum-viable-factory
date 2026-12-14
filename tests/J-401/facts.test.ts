// J-401: Workers write back facts (PRD-004, kit E4).
// Before releasing its claim, a worker returns facts: short statements anchored to the files they concern, each
// stamped with the commit it was observed at. The gate records them as fact nodes the intent yields, and records a
// `uses` edge for each fact the worker's brief contained and its trace shows it relied on. A worker's facts are its
// own words: they are data, checked for shape, and a batch with any malformed fact is refused whole.
// Locked once merged: an implementation pull request may not change it (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FileGraphStore } from "../../src/store/file.ts";
import { recordFacts, type FactInput } from "../../src/gate/facts.ts";

const COMMIT = "0123456789abcdef0123456789abcdef01234567";
const NOW = new Date("2026-06-01T12:00:00Z");

async function setup(dir = mkdtempSync(join(tmpdir(), "j401-facts-"))) {
  const s = await FileGraphStore.open(dir);
  await s.addNode({ id: "J-1", graph: "prd", kind: "job", title: "Export" });
  await s.addNode({ id: "I-1", graph: "exploration", kind: "intent", title: "build export" });
  await s.addEdge({ src: "I-1", dst: "J-1", kind: "spawns" });
  for (const id of ["F-old-1", "F-old-2", "F-old-3"]) {
    await s.addNode({ id, graph: "exploration", kind: "fact", title: id, payload: { statement: id, commit: COMMIT } });
  }
  return { s, dir };
}

const FACTS: FactInput[] = [
  { statement: "The export API rejects bodies over 1 MB.", anchors: ["src/export/api.ts"], commit: COMMIT },
  { statement: "Dates are stored in UTC.", anchors: ["src/db/schema.ts", "src/export/format.ts"], commit: COMMIT },
];

// The PRD-004 test for J-401.
test("a fixture intent's facts appear in state/ with their anchors and commits", async () => {
  const { s, dir } = await setup();
  const ids = await recordFacts(s, { intentId: "I-1", facts: FACTS, brief: [], reliedOn: [] }, { now: NOW });
  assert.equal(ids.length, 2);

  const reopened = await FileGraphStore.open(dir);
  for (const [i, id] of ids.entries()) {
    const node = await reopened.getNode(id);
    assert.equal(node?.graph, "exploration");
    assert.equal(node?.kind, "fact");
    assert.equal(node?.payload?.["statement"], FACTS[i]!.statement);
    assert.equal(node?.payload?.["commit"], COMMIT);
    assert.deepEqual((await reopened.listAnchors(id)).sort(), [...FACTS[i]!.anchors].sort());
  }
  const yields = (await reopened.listEdges({ kind: "yields", src: "I-1" })).map((e) => e.dst).sort();
  assert.deepEqual(yields, [...ids].sort());

  const onDisk = readdirSync(dir).map((f) => readFileSync(join(dir, f), "utf8")).join("\n");
  for (const f of FACTS) {
    assert.ok(onDisk.includes(f.statement), "the statement is in state/");
    for (const a of f.anchors) assert.ok(onDisk.includes(a), "each anchor is in state/");
  }
  assert.ok(onDisk.includes(COMMIT), "the commit is in state/");
});

test("a uses edge is recorded for each fact both in the brief and relied on, and no other", async () => {
  const { s } = await setup();
  await recordFacts(s, {
    intentId: "I-1",
    facts: FACTS,
    brief: ["F-old-1", "F-old-2"],
    reliedOn: ["F-old-2", "F-old-3"],
  }, { now: NOW });
  const uses = (await s.listEdges({ kind: "uses", src: "I-1" })).map((e) => e.dst);
  assert.deepEqual(uses, ["F-old-2"], "in the brief and relied on; not F-old-1 (unused), not F-old-3 (never given)");
});

test("a batch with any malformed fact is refused whole, and nothing is recorded", async () => {
  const bad: [string, Partial<FactInput>][] = [
    ["an empty statement", { statement: "  " }],
    ["a statement that is not short", { statement: "x".repeat(501) }],
    ["no anchors", { anchors: [] }],
    ["an absolute anchor", { anchors: ["/etc/passwd"] }],
    ["an anchor that climbs out", { anchors: ["src/../../secrets"] }],
    ["a commit that is not a full SHA", { commit: "abc123" }],
  ];
  for (const [why, over] of bad) {
    const { s } = await setup();
    const before = (await s.listNodes({ kind: "fact" })).length;
    await assert.rejects(recordFacts(s, { intentId: "I-1", facts: [FACTS[0]!, { ...FACTS[1]!, ...over }], brief: [], reliedOn: [] }, { now: NOW }), why);
    assert.equal((await s.listNodes({ kind: "fact" })).length, before, `${why}: no fact recorded`);
    assert.deepEqual(await s.listEdges({ kind: "yields" }), [], `${why}: no edge recorded`);
  }
});

test("facts are recorded only for an intent that exists", async () => {
  const { s } = await setup();
  await assert.rejects(recordFacts(s, { intentId: "I-404", facts: FACTS, brief: [], reliedOn: [] }, { now: NOW }), /I-404/);
});

test("a uses edge is never recorded to something that is not a fact", async () => {
  const { s } = await setup();
  await recordFacts(s, { intentId: "I-1", facts: [], brief: ["J-1", "F-old-1"], reliedOn: ["J-1", "F-old-1"] }, { now: NOW });
  assert.deepEqual((await s.listEdges({ kind: "uses" })).map((e) => e.dst), ["F-old-1"]);
});
