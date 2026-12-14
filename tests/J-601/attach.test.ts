// J-601: Requirements attach to every job by code (PRD-006, ADR-0016, kit E14).
// Each in-force requirement in enterprise/ attaches to every job with an `inherits` edge. Code computes the
// unattached pairs, and they must be zero. A draft requirement attaches to nothing. A requirement the loader cannot
// read stops the load: it is never silently dropped.
// Locked once merged: an implementation pull request may not change it (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MemoryGraphStore } from "../../src/store/memory.ts";
import { attachRequirements, loadRequirements, unattachedRequirements } from "../../src/enterprise/requirements.ts";

interface Fixture {
  id: string;
  title?: string;
  owner?: string;
  scope?: string;
  status?: string;
  statement?: string;
}

function enterpriseDir(...requirements: Fixture[]): string {
  const dir = mkdtempSync(join(tmpdir(), "j601-"));
  for (const r of requirements) addRequirement(dir, r);
  return dir;
}

function addRequirement(dir: string, r: Fixture): void {
  mkdirSync(join(dir, r.id), { recursive: true });
  const body = { title: `${r.id} title`, owner: "security", scope: "every-job", status: "in-force", statement: `${r.id} must hold.`, ...r };
  writeFileSync(join(dir, r.id, "requirement.json"), JSON.stringify(body, null, 2));
}

async function job(store: MemoryGraphStore, id: string): Promise<void> {
  await store.addNode({ id, graph: "prd", kind: "job", title: id });
}

async function inherits(store: MemoryGraphStore): Promise<string[]> {
  return (await store.listEdges({ kind: "inherits" })).map((e) => `${e.src}->${e.dst}`).sort();
}

test("each in-force requirement is loaded as an enterprise requirement node with its owner and statement", async () => {
  const s = new MemoryGraphStore();
  await loadRequirements(s, enterpriseDir({ id: "ER-001", owner: "secops", statement: "No secrets committed." }));
  const node = await s.getNode("ER-001");
  assert.equal(node?.graph, "enterprise");
  assert.equal(node?.kind, "requirement");
  assert.equal(node?.status, "open");
  assert.equal(node?.payload?.["owner"], "secops");
  assert.equal(node?.payload?.["statement"], "No secrets committed.");
});

// The PRD-006 test for J-601, first half.
test("adding a job adds an inherits edge to every requirement", async () => {
  const s = new MemoryGraphStore();
  await loadRequirements(s, enterpriseDir({ id: "ER-001" }, { id: "ER-002" }));
  await job(s, "J-1");
  assert.equal((await unattachedRequirements(s)).length, 2);
  await attachRequirements(s);
  assert.deepEqual(await inherits(s), ["J-1->ER-001", "J-1->ER-002"]);

  await job(s, "J-2");
  assert.deepEqual(await unattachedRequirements(s), [
    { jobId: "J-2", requirementId: "ER-001" },
    { jobId: "J-2", requirementId: "ER-002" },
  ]);
  await attachRequirements(s);
  assert.deepEqual(await inherits(s), ["J-1->ER-001", "J-1->ER-002", "J-2->ER-001", "J-2->ER-002"]);
  assert.deepEqual(await unattachedRequirements(s), []);
});

// The PRD-006 test for J-601, second half.
test("adding a requirement adds an edge to every existing job, including proven ones", async () => {
  const s = new MemoryGraphStore();
  const dir = enterpriseDir({ id: "ER-001" });
  await loadRequirements(s, dir);
  await job(s, "J-1");
  await job(s, "J-2");
  await s.setStatus("J-2", "proven");
  await attachRequirements(s);

  addRequirement(dir, { id: "ER-002" });
  await loadRequirements(s, dir);
  assert.deepEqual(await unattachedRequirements(s), [
    { jobId: "J-1", requirementId: "ER-002" },
    { jobId: "J-2", requirementId: "ER-002" },
  ]);
  const added = await attachRequirements(s);
  assert.equal(added.length, 2);
  assert.deepEqual(await inherits(s), ["J-1->ER-001", "J-1->ER-002", "J-2->ER-001", "J-2->ER-002"]);
});

test("attaching is idempotent, and loading twice adds nothing twice", async () => {
  const s = new MemoryGraphStore();
  const dir = enterpriseDir({ id: "ER-001" });
  await loadRequirements(s, dir);
  await loadRequirements(s, dir);
  await job(s, "J-1");
  await attachRequirements(s);
  assert.deepEqual(await attachRequirements(s), []);
  assert.deepEqual(await inherits(s), ["J-1->ER-001"]);
  assert.equal((await s.listNodes({ graph: "enterprise" })).length, 1);
});

test("a draft requirement attaches to nothing", async () => {
  const s = new MemoryGraphStore();
  await loadRequirements(s, enterpriseDir({ id: "ER-001" }, { id: "ER-004", status: "draft" }));
  await job(s, "J-1");
  await attachRequirements(s);
  assert.deepEqual(await inherits(s), ["J-1->ER-001"]);
  assert.deepEqual(await unattachedRequirements(s), []);
});

test("a superseded requirement attaches to nothing", async () => {
  const s = new MemoryGraphStore();
  await loadRequirements(s, enterpriseDir({ id: "ER-001" }, { id: "ER-002" }));
  await s.setStatus("ER-002", "superseded");
  await job(s, "J-1");
  await attachRequirements(s);
  assert.deepEqual(await inherits(s), ["J-1->ER-001"]);
});

test("a requirement with a scope the code does not know attaches to every job: it fails closed", async () => {
  const s = new MemoryGraphStore();
  await loadRequirements(s, enterpriseDir({ id: "ER-009", scope: "jobs-touching-payments" }));
  await job(s, "J-1");
  await attachRequirements(s);
  assert.deepEqual(await inherits(s), ["J-1->ER-009"]);
});

test("only jobs inherit requirements", async () => {
  const s = new MemoryGraphStore();
  await loadRequirements(s, enterpriseDir({ id: "ER-001" }));
  await s.addNode({ id: "O-1", graph: "prd", kind: "outcome", title: "an outcome" });
  await s.addNode({ id: "T-1", graph: "exploration", kind: "test", title: "a test" });
  await attachRequirements(s);
  assert.deepEqual(await inherits(s), []);
});

test("a requirement the loader cannot read stops the load and names the folder", async () => {
  const cases: [string, (dir: string) => void][] = [
    ["no owner", (d) => addRequirement(d, { id: "ER-001", owner: "" })],
    ["no statement", (d) => addRequirement(d, { id: "ER-001", statement: "" })],
    ["an unknown status", (d) => addRequirement(d, { id: "ER-001", status: "maybe" })],
    ["an id that does not match its folder", (d) => {
      mkdirSync(join(d, "ER-001"));
      writeFileSync(join(d, "ER-001", "requirement.json"), JSON.stringify({ id: "ER-002", title: "t", owner: "o", scope: "every-job", status: "in-force", statement: "s" }));
    }],
    ["no requirement.json", (d) => mkdirSync(join(d, "ER-001"))],
    ["broken JSON", (d) => { mkdirSync(join(d, "ER-001")); writeFileSync(join(d, "ER-001", "requirement.json"), "{ owner: "); }],
  ];
  for (const [why, make] of cases) {
    const dir = mkdtempSync(join(tmpdir(), "j601-bad-"));
    make(dir);
    const s = new MemoryGraphStore();
    await assert.rejects(loadRequirements(s, dir), /ER-001/, why);
    assert.deepEqual(await s.listNodes({ graph: "enterprise" }), [], `${why}: nothing is loaded`);
  }
});

test("a missing enterprise/ folder loads no requirements", async () => {
  const s = new MemoryGraphStore();
  await loadRequirements(s, join(tmpdir(), "j601-does-not-exist"));
  assert.deepEqual(await s.listNodes({ graph: "enterprise" }), []);
});
