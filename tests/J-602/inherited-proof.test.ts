// J-602: Inherited requirements are part of proof (PRD-006, ADR-0016 rule 3, kit E14).
// A job inherits every requirement in enterprise/ (J-601). The proof query (J-201) keeps it unproven while any
// inherited requirement lacks a passing enforcing test, unless a waiver for that job and requirement is recorded by
// the requirement's owner, with a reason, and has not expired.
// Locked once merged: an implementation pull request may not change it (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MemoryGraphStore } from "../../src/store/memory.ts";
import { provenJobIds } from "../../src/proof/proven.ts";
import { attachRequirements, loadRequirements } from "../../src/enterprise/requirements.ts";

const NOW = new Date("2026-06-01T12:00:00Z");
const DAY = 24 * 60 * 60_000;
const at = (ms: number) => new Date(NOW.getTime() + ms);

function enterprise(dir: string, id: string, owner: string): void {
  mkdirSync(join(dir, id), { recursive: true });
  writeFileSync(join(dir, id, "requirement.json"), JSON.stringify({
    id, title: `${id} title`, owner, scope: "every-job", status: "in-force", statement: `${id} must hold.`,
  }));
}

/** A job whose own test passes, inheriting ER-001 (owner secops) through the real loader and attacher. */
async function setup() {
  const dir = mkdtempSync(join(tmpdir(), "j602-"));
  enterprise(dir, "ER-001", "secops");
  const s = new MemoryGraphStore();
  await loadRequirements(s, dir);
  for (const id of ["J-1", "J-2"]) {
    await s.addNode({ id, graph: "prd", kind: "job", title: id });
    await s.addNode({ id: `${id}-own`, graph: "exploration", kind: "test", title: `${id} own test` });
    await s.addEdge({ src: `${id}-own`, dst: id, kind: "proves" });
    await s.recordEvidence({ testNode: `${id}-own`, checkType: "integration", passed: true, runAt: NOW });
  }
  await attachRequirements(s);
  return { s, dir };
}

const proven = async (s: MemoryGraphStore, now: Date = NOW) => [...(await provenJobIds(s, ["integration"], now))].sort();
const waiver = (over: Partial<{ jobId: string; requirementId: string; approvedBy: string; reason: string; expiresAt: Date }> = {}) => ({
  jobId: "J-1", requirementId: "ER-001", approvedBy: "secops", reason: "scanner migration in progress", expiresAt: at(30 * DAY), ...over,
});

// The PRD-006 test for J-602.
test("a job passing its own tests but not an inherited requirement is unproven; a current waiver proves it; its expiry unproves it", async () => {
  const { s } = await setup();
  assert.deepEqual(await proven(s), []);
  await s.addWaiver(waiver());
  assert.deepEqual(await proven(s), ["J-1"]);
  assert.deepEqual(await proven(s, at(31 * DAY)), [], "the waiver has expired");
});

test("a waiver stops counting at the instant it expires", async () => {
  const { s } = await setup();
  await s.addWaiver(waiver({ expiresAt: at(DAY) }));
  assert.deepEqual(await proven(s, at(DAY - 1)), ["J-1"]);
  assert.deepEqual(await proven(s, at(DAY)), []);
});

test("an enforcing test that proves the job satisfies the requirement, and a failing one unproves it", async () => {
  const { s } = await setup();
  await s.addNode({ id: "ER-001-J-1", graph: "exploration", kind: "test", title: "no secrets in J-1's patch" });
  await s.addEdge({ src: "ER-001-J-1", dst: "J-1", kind: "proves" });
  await s.addEdge({ src: "ER-001-J-1", dst: "ER-001", kind: "enforces" });
  await s.recordEvidence({ testNode: "ER-001-J-1", checkType: "static", passed: true, runAt: NOW });
  assert.deepEqual(await proven(s), ["J-1"]);
  await s.recordEvidence({ testNode: "ER-001-J-1", checkType: "static", passed: false, runAt: at(1) });
  assert.deepEqual(await proven(s), []);
});

test("a waiver approved by anyone but the requirement's owner does not count", async () => {
  const { s } = await setup();
  for (const approvedBy of ["product-owner", "worker", "", "SECOPS"]) await s.addWaiver(waiver({ approvedBy }));
  assert.deepEqual(await proven(s), []);
});

test("a waiver without a reason does not count", async () => {
  const { s } = await setup();
  for (const reason of ["", "   "]) await s.addWaiver(waiver({ reason }));
  assert.deepEqual(await proven(s), []);
});

test("a waiver covers only its own job and its own requirement", async () => {
  const { s, dir } = await setup();
  enterprise(dir, "ER-002", "privacy");
  await loadRequirements(s, dir);
  await attachRequirements(s);
  await s.addWaiver(waiver({ jobId: "J-2" }));
  await s.addWaiver(waiver({ requirementId: "ER-002", approvedBy: "privacy" }));
  assert.deepEqual(await proven(s), [], "J-1 still lacks ER-001; J-2 still lacks ER-002");
  await s.addWaiver(waiver());
  assert.deepEqual(await proven(s), ["J-1"]);
});

test("a requirement added after a job is proven makes it unproven until it passes or is waived", async () => {
  const { s, dir } = await setup();
  await s.addWaiver(waiver());
  assert.deepEqual(await proven(s), ["J-1"]);
  enterprise(dir, "ER-002", "privacy");
  await loadRequirements(s, dir);
  await attachRequirements(s);
  assert.deepEqual(await proven(s), []);
  await s.addWaiver(waiver({ requirementId: "ER-002", approvedBy: "privacy", reason: "no personal data in scope" }));
  assert.deepEqual(await proven(s), ["J-1"]);
});
