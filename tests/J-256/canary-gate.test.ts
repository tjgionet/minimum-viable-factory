// J-256 (ADR-0005 rule 4, kit V3): the canary's hollow code is tried on the gate that builds use, not on one of its own.
// Locked once merged.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { canaryVerdict, runCanary } from "../../src/canary/canary.ts";

const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");

test("[J-256#1] the gate that builds use refuses the hollow code for its failed check, and merges and proves the real one", async () => {
  const r = await runCanary();
  assert.deepEqual(r.hollow.refused, ["check_failed"]);
  assert.deepEqual([r.hollow.applied, r.hollow.merge, r.hollow.proven], [true, false, false]);
  assert.ok(r.hollow.evidence.some((e) => e.checkType === "integration" && !e.passed), "its tests really ran, and failed");
  assert.deepEqual([r.control.merge, r.control.proven, r.control.refused], [true, true, []]);
  assert.deepEqual(r.control.evidence.map((e) => [e.checkType, e.passed]).sort(), [["integration", true], ["type_check", true]]);
  assert.ok(canaryVerdict(r).ok);
});

test("[J-256#2] when the gate is told that failed checks passed, or that good ones failed, the canary fails", async () => {
  const [lied, never] = await Promise.all([runCanary(() => true), runCanary(() => false)]);
  assert.equal(canaryVerdict(lied).ok, false, "tests that pass before the code are not a pass either");
  assert.equal(canaryVerdict(never).ok, false, JSON.stringify(never.control));
});

test("[J-256#3] the canary and a build put the same parts together", () => {
  const canary = read("src/canary/canary.ts"), live = read("src/gate/job-apply-cli.ts");
  for (const part of ["jobWriter(", "applyAndMerge(", "earlyPassCheck(", "jobEvidence(", "recordDelivery(", "whole:", "readTypecheck:"]) {
    assert.ok(live.includes(part), `a build uses ${part}`);
    assert.ok(canary.includes(part), `the canary uses ${part}`);
  }
  assert.doesNotMatch(canary, /gateJob|^import \{[^}]*\} from "\.\.\/gate\/run\.ts"/m, "nothing runs the older gate");
});

test("[J-256#4] the canary runs again when what the gate loads to decide changes", () => {
  const yml = read(".github/workflows/canary.yml");
  for (const dir of ["gate", "proof", "store", "build-job", "coordinator", "enterprise", "planning", "canary"]) assert.ok(yml.includes(`"src/${dir}/**"`), dir);
});
