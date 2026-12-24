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
// Changed 2026-12-24 with the owner's yes (ADR-0041): requirements no longer attach to jobs (J-162, kit 0.20.0); the
// attachment tests are gone, the loader's stay.
import { loadRequirements } from "../../src/enterprise/requirements.ts";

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
