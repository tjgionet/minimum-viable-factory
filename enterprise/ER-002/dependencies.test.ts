// ER-002 Dependencies verified (PRD-006, J-603; ADR-0009, ADR-0016). The requirement's own locked tests.
// A job meets ER-002 when every dependency change recorded for it was verified (J-305). Its lockfile cannot change
// through a worker patch at all (J-203).
import { test } from "node:test";
import assert from "node:assert/strict";
import { MemoryGraphStore } from "../../src/store/memory.ts";
import { dependenciesVerified } from "../../src/gate/enforce.ts";

async function store(...changes: { jobId: string; verified: boolean }[]) {
  const s = new MemoryGraphStore();
  for (const id of ["J-1", "J-2"]) await s.addNode({ id, graph: "prd", kind: "job", title: id });
  for (const [i, c] of changes.entries()) {
    await s.recordDependencyChange({
      jobId: c.jobId, ecosystem: "npm", package: `pkg-${i}`, version: "1.0.0", change: "add", why: "needed",
      verified: c.verified, checks: [], recordedAt: new Date("2026-06-01T00:00:00Z"),
    });
  }
  return s;
}

test("a job with no dependency changes meets ER-002", async () => {
  assert.equal((await dependenciesVerified(await store(), "J-1")).passed, true);
});

test("a job whose dependency changes were all verified meets ER-002", async () => {
  const s = await store({ jobId: "J-1", verified: true }, { jobId: "J-1", verified: true });
  assert.equal((await dependenciesVerified(s, "J-1")).passed, true);
});

test("a job with any unverified dependency change does not meet ER-002, and the result names it", async () => {
  const s = await store({ jobId: "J-1", verified: true }, { jobId: "J-1", verified: false });
  const r = await dependenciesVerified(s, "J-1");
  assert.equal(r.passed, false);
  assert.match(r.detail, /pkg-1@1\.0\.0/);
});

test("another job's unverified dependency does not count against this one", async () => {
  const s = await store({ jobId: "J-2", verified: false });
  assert.equal((await dependenciesVerified(s, "J-1")).passed, true);
  assert.equal((await dependenciesVerified(s, "J-2")).passed, false);
});
