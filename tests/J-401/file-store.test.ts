// J-401 (PRD-004, kit E4, E12): the graph persists in state/. The file store is a GraphStore: it passes the same
// contract suite as every other store (J-201), and everything written to it is there after it is reopened.
// A file it cannot read stops it from opening, naming the file and line: it never guesses.
// Locked once merged: an implementation pull request may not change it (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { graphStoreContract } from "../J-201/graph-store.contract.ts";
import { FileGraphStore } from "../../src/store/file.ts";

const fresh = () => mkdtempSync(join(tmpdir(), "j401-state-"));

graphStoreContract("file store", () => FileGraphStore.open(fresh()));

test("everything written is there after the store is reopened", async () => {
  const dir = fresh();
  const a = await FileGraphStore.open(dir);
  await a.addNode({ id: "J-1", graph: "prd", kind: "job", title: "A job", payload: { criteria: ["one", "two"] } });
  await a.addNode({ id: "T-1", graph: "exploration", kind: "test", title: "A test" });
  await a.addNode({ id: "ER-001", graph: "enterprise", kind: "requirement", title: "No secrets", payload: { owner: "secops" } });
  await a.addEdge({ src: "T-1", dst: "J-1", kind: "proves" });
  await a.setStatus("J-1", "failed");
  await a.recordEvidence({ testNode: "T-1", checkType: "integration", passed: true, runAt: new Date("2026-06-01T12:00:00.123Z"), commit: "c".repeat(40), runLink: "r" });
  await a.addWaiver({ jobId: "J-1", requirementId: "ER-001", approvedBy: "secops", reason: "later", expiresAt: new Date("2026-07-01T00:00:00Z") });
  await a.recordDependencyChange({ jobId: "J-1", ecosystem: "npm", package: "ms", version: "2.1.3", change: "add", why: "time", verified: true, checks: [{ check: "exists", passed: true, detail: "ok" }], recordedAt: new Date("2026-06-01T00:00:00Z") });
  await a.addAnchor("T-1", "src/report.ts");

  const b = await FileGraphStore.open(dir);
  assert.deepEqual(await b.getNode("J-1"), { id: "J-1", graph: "prd", kind: "job", status: "failed", title: "A job", payload: { criteria: ["one", "two"] } });
  assert.deepEqual(await b.listEdges({ kind: "proves" }), [{ src: "T-1", dst: "J-1", kind: "proves" }]);
  const [ev] = await b.listEvidence("T-1");
  assert.ok(ev?.runAt instanceof Date, "dates come back as dates");
  assert.equal(ev?.runAt.toISOString(), "2026-06-01T12:00:00.123Z");
  assert.equal(ev?.commit, "c".repeat(40));
  const [w] = await b.listWaivers("J-1");
  assert.ok(w?.expiresAt instanceof Date);
  assert.equal(w?.approvedBy, "secops");
  const [d] = await b.listDependencyChanges();
  assert.ok(d?.recordedAt instanceof Date);
  assert.deepEqual(d?.checks, [{ check: "exists", passed: true, detail: "ok" }]);
  assert.deepEqual(await b.listAnchors("T-1"), ["src/report.ts"]);
});

test("the store writes only append-only JSON Lines files in its directory", async () => {
  const dir = fresh();
  const s = await FileGraphStore.open(dir);
  await s.addNode({ id: "J-1", graph: "prd", kind: "job", title: "A job" });
  await s.setStatus("J-1", "proven");
  for (const f of readdirSync(dir)) assert.match(f, /\.jsonl$/, f);
});

test("a line the store cannot read stops it from opening, naming the file and line", async () => {
  const dir = fresh();
  const s = await FileGraphStore.open(dir);
  await s.addNode({ id: "J-1", graph: "prd", kind: "job", title: "A job" });
  const file = readdirSync(dir).find((f) => f.startsWith("nodes"))!;
  appendFileSync(join(dir, file), "{ not json\n");
  await assert.rejects(FileGraphStore.open(dir), new RegExp(`${file.replace(".", "\\.")}:2`));
});

test("a record that breaks the store's rules on disk stops it from opening", async () => {
  const dir = fresh();
  const s = await FileGraphStore.open(dir);
  await s.addNode({ id: "J-1", graph: "prd", kind: "job", title: "A job" });
  const file = readdirSync(dir).find((f) => f.startsWith("nodes"))!;
  appendFileSync(join(dir, file), JSON.stringify({ op: "node", node: { id: "J-1", graph: "prd", kind: "job", status: "open" } }) + "\n");
  await assert.rejects(FileGraphStore.open(dir), /J-1/);
});

test("a write that breaks a rule is refused and never persisted", async () => {
  const dir = fresh();
  const s = await FileGraphStore.open(dir);
  await s.addNode({ id: "J-1", graph: "prd", kind: "job", title: "A job" });
  await assert.rejects(s.addNode({ id: "J-1", graph: "prd", kind: "job", title: "again" }));
  await assert.rejects(s.addEdge({ src: "J-1", dst: "missing", kind: "requires" }));
  const reopened = await FileGraphStore.open(dir);
  assert.equal((await reopened.listNodes({})).length, 1);
  assert.deepEqual(await reopened.listEdges({}), []);
});

test("anchors are kept per node, once each", async () => {
  const s = await FileGraphStore.open(fresh());
  await s.addNode({ id: "F-1", graph: "exploration", kind: "fact", title: "f" });
  await s.addAnchor("F-1", "src/a.ts");
  await s.addAnchor("F-1", "src/a.ts");
  await s.addAnchor("F-1", "src/b.ts");
  assert.deepEqual((await s.listAnchors("F-1")).sort(), ["src/a.ts", "src/b.ts"]);
  assert.deepEqual(await s.listAnchors("nobody"), []);
  await assert.rejects(s.addAnchor("missing", "src/a.ts"), /missing/);
});
