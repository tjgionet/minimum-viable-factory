// J-162 (ADR-0016, ADR-0047; kit 0.20.0): the job-level `inherits` is culled. The owner, 2026-12-24: "Nothing should
// hold another", and "please record the job level inherits so it isn't a lost finding". Requirements no longer attach
// to jobs (J-601), a job's proof no longer waits on a requirement it inherited (J-602), and the per-job enforcement
// (J-603) is gone: each requirement is checked as itself on the product's main (J-137, src/gate/main-reports and
// src/enterprise/mandates.ts), and reported once, as the requirement's.
//   src/enterprise/requirements.ts exports no attachRequirements or unattachedRequirements.
//   src/proof/proven.ts provenJobIds reads no "inherits" edge; src/gate/enforce.ts keeps only ER-002's dependency
//   check (dependenciesVerified), not the per-job enforcement (enforceRequirements).
//   No file under src/ writes or reads an "inherits" edge; graph-store keeps the kind only so old records still load.
// Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import * as requirements from "../../src/enterprise/requirements.ts";
import * as enforce from "../../src/gate/enforce.ts";
import { MemoryGraphStore } from "../../src/store/memory.ts";
import { provenJobIds } from "../../src/proof/proven.ts";

const SRC = fileURLToPath(new URL("../../src/", import.meta.url));
const files = (dir: string): string[] => readdirSync(dir).flatMap((f) => {
  const p = join(dir, f);
  return statSync(p).isDirectory() ? files(p) : p.endsWith(".ts") ? [p] : [];
});

test("requirements no longer attach to jobs, and the per-job enforcement is gone", () => {
  assert.equal("attachRequirements" in requirements, false);
  assert.equal("unattachedRequirements" in requirements, false);
  assert.equal("enforceRequirements" in enforce, false);
  assert.equal(typeof enforce.dependenciesVerified, "function");
  const using = files(SRC).filter((f) => /kind:\s*"inherits"/.test(readFileSync(f, "utf8")));
  assert.deepEqual(using, [], "no code writes or reads an inherits edge");
});

test("a job's proof does not wait on a requirement it inherited in old records", async () => {
  const s = new MemoryGraphStore();
  await s.addNode({ id: "J-1", graph: "prd", kind: "job", title: "Take payment" });
  await s.addNode({ id: "ER-9", graph: "enterprise", kind: "requirement", title: "No secrets", payload: { owner: "secops" } });
  await s.addNode({ id: "tests/J-1/a.test.ts", graph: "exploration", kind: "test", title: "a" });
  await s.addEdge({ src: "tests/J-1/a.test.ts", dst: "J-1", kind: "proves" });
  await s.addEdge({ src: "J-1", dst: "ER-9", kind: "inherits" });
  await s.recordEvidence({ testNode: "tests/J-1/a.test.ts", checkType: "integration", passed: true, runAt: new Date(0), commit: "a".repeat(40), runLink: "l" });
  assert.deepEqual(await provenJobIds(s, ["integration"], new Date()), ["J-1"]);
});
