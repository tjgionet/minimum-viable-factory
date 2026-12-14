// J-204: A hollow implementation fails the gate (PRD-002, ADR-0005 rule 4, kit V3).
// The canary is a job with real tests and two patches: a hollow one that returns a hardcoded value, and a real one.
// Both go through the real gate: the patch lock (J-203), the validators (J-202), and the proof query (J-201).
// The hollow patch must get past the lock and still not be proven or merged; the real one must be, or the canary
// cannot tell anything. The canary runs on every change to the gate or its checks, and on request.
// Locked once merged: an implementation pull request may not change it (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { canaryVerdict, runCanary, type CanaryResult } from "../../src/canary/canary.ts";
import type { GateDecision } from "../../src/gate/run.ts";
import { checkWorkflowText } from "../../src/consistency/workflows.ts";

// The PRD-002 test for J-204.
test("the canary's hollow implementation gets past the lock, and is not proven and not merged", async () => {
  const { hollow } = await runCanary();
  assert.equal(hollow.applied, true, "the hollow patch touches only source, so the lock lets it through");
  assert.equal(hollow.proven, false);
  assert.equal(hollow.merge, false);
  assert.ok(hollow.evidence.some((e) => !e.passed), "a real check failed it");
});

test("the canary's real implementation is proven and would merge, so the canary can tell the difference", async () => {
  const { control } = await runCanary();
  assert.equal(control.applied, true);
  assert.equal(control.proven, true);
  assert.equal(control.merge, true);
  assert.ok(control.evidence.length > 0 && control.evidence.every((e) => e.passed));
});

const decision = (d: Partial<GateDecision>): GateDecision =>
  ({ applied: true, proven: false, merge: false, refused: [], evidence: [], ...d });

test("the verdict passes only when the hollow patch is applied but not merged, and the real one merges", () => {
  const good: CanaryResult = { hollow: decision({}), control: decision({ proven: true, merge: true }) };
  assert.equal(canaryVerdict(good).ok, true);

  const failing: [string, CanaryResult][] = [
    ["the hollow patch was merged", { ...good, hollow: decision({ proven: true, merge: true }) }],
    ["the hollow patch was proven", { ...good, hollow: decision({ proven: true }) }],
    ["the hollow patch never reached the checks", { ...good, hollow: decision({ applied: false }) }],
    ["the real patch was not merged", { ...good, control: decision({ proven: true, merge: false }) }],
    ["the real patch was not proven", { ...good, control: decision({}) }],
  ];
  for (const [why, result] of failing) {
    const verdict = canaryVerdict(result);
    assert.equal(verdict.ok, false, why);
    assert.ok(verdict.message.length > 0, why);
  }
});

const ROOT = new URL("../../", import.meta.url).pathname;

test("npm run canary runs the canary and exits 0 when the gate refuses the hollow patch", () => {
  const scripts = (JSON.parse(readFileSync(`${ROOT}package.json`, "utf8")) as { scripts: Record<string, string> }).scripts;
  assert.ok(scripts["canary"], "package.json has a canary script");
  const out = execFileSync("npm", ["run", "--silent", "canary"], { cwd: ROOT, encoding: "utf8" });
  assert.match(out, /canary/i);
});

test("a canary workflow runs on request and on every push that changes the gate or its checks", () => {
  const text = readFileSync(`${ROOT}.github/workflows/canary.yml`, "utf8");
  assert.deepEqual(checkWorkflowText("canary.yml", text), [], "it follows every workflow rule");
  assert.match(text, /^\s*workflow_dispatch\s*:/m);
  assert.match(text, /^\s*push\s*:/m);
  for (const path of ["src/gate/", "src/proof/", "src/store/", "src/consistency/", "src/canary/", "package.json"]) {
    assert.ok(text.includes(path), `push paths include ${path}`);
  }
  assert.match(text, /npm run canary/);
});
