// J-164 (ADR-0016, ADR-0047; kit 0.20.0): job-level waivers and the `enforces` edge are culled. Since J-162 nothing
// holds a job back, so there is nothing for a job's waiver to release, and each requirement is checked as itself
// (J-137), so no test node enforces one for a job.
//   src/store/: no store has addWaiver or listWaivers; the records have no "waiver" record and no waivers.jsonl.
//   src/store/graph-store.ts: EdgeKind has no "enforces".
//   A waivers.jsonl left in old records is not read, and does not stop them from loading.
// Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { FileGraphStore } from "../../src/store/file.ts";
import { RecordingStore } from "../../src/store/github-records.ts";
import { MemoryGraphStore } from "../../src/store/memory.ts";
import { applyRecord, isStateFile, parseRecord } from "../../src/store/records.ts";

const SRC = fileURLToPath(new URL("../../src/", import.meta.url));
const files = (dir: string): string[] => readdirSync(dir).flatMap((f) => {
  const p = join(dir, f);
  return statSync(p).isDirectory() ? files(p) : p.endsWith(".ts") ? [p] : [];
});
const WAIVER = JSON.stringify({ op: "waiver", waiver: { jobId: "J-1", requirementId: "ER-001", approvedBy: "secops", reason: "later", expiresAt: "2026-07-01T00:00:00Z" } });

test("no store writes or reads a job-level waiver, and the records have no place for one", async () => {
  const memory = new MemoryGraphStore();
  const stores = { memory, file: await FileGraphStore.open(mkdtempSync(join(tmpdir(), "j164-"))), recording: new RecordingStore(memory) };
  for (const [name, store] of Object.entries(stores)) {
    for (const method of ["addWaiver", "listWaivers"]) assert.equal(method in store, false, `${name} store: ${method}`);
  }
  assert.equal(isStateFile("waivers.jsonl"), false);
  await memory.addNode({ id: "J-1", graph: "prd", kind: "job", title: "A job" });
  await memory.addNode({ id: "ER-001", graph: "enterprise", kind: "requirement", title: "No secrets" });
  await assert.rejects(async () => applyRecord(memory, parseRecord(WAIVER)), /unknown record/);
});

test("no code names the enforces edge", () => {
  assert.deepEqual(files(SRC).filter((f) => /["']enforces["']/.test(readFileSync(f, "utf8"))), []);
});

test("a waivers file left in old records is not read, and does not stop them from loading", async () => {
  const dir = mkdtempSync(join(tmpdir(), "j164-old-"));
  const before = await FileGraphStore.open(dir);
  await before.addNode({ id: "J-1", graph: "prd", kind: "job", title: "A job" });
  writeFileSync(join(dir, "waivers.jsonl"), WAIVER + "\n"); // names ER-001, which these records do not hold
  const after = await FileGraphStore.open(dir);
  assert.equal((await after.getNode("J-1"))?.title, "A job");
});
