// J-106 slice: the workflow that builds one job of a product, tests then code, through the gate (ADR-0002, ADR-0004,
// ADR-0005, ADR-0012, ADR-0022, ADR-0023). The owner starts it for one product repository. Four jobs:
//   tests (factory-agents) -> merge-tests (factory-gate) -> implementation (factory-agents) -> merge-implementation
//   (factory-gate). Model jobs never write and never touch the gate's key; gate jobs never call a model and hold no
//   write access to this repository. The implementation runs only after the tests have merged, or were already on
//   the product's main, and builds the job the tests stage chose.
// Locked once merged: an implementation pull request may not change it (ADR-0005).
//
// The implementation is .github/workflows/build-job.yml, run as:
//   node src/build-job/build-cli.ts tests|implementation   (outputs job and patch; PRODUCT, and JOB for implementation)
//   node src/gate/job-apply-cli.ts                         (PATCH)
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { checkWorkflowText } from "../../src/consistency/workflows.ts";

const WORKFLOW = new URL("../../.github/workflows/build-job.yml", import.meta.url);

function jobBlock(text: string, name: string): string {
  const start = text.indexOf(`\n  ${name}:\n`);
  assert.ok(start >= 0, `job ${name}`);
  const rest = text.slice(start + 1);
  const next = rest.slice(1).search(/\n  [a-z-]+:\n/);
  return next < 0 ? rest : rest.slice(0, next + 1);
}

function permissionsOf(block: string): string[] {
  const after = block.slice(block.indexOf("    permissions:")).split("\n").slice(1);
  const end = after.findIndex((l) => !/^ {6}\S/.test(l));
  return after.slice(0, end < 0 ? after.length : end).map((l) => l.trim()).sort();
}

test("the workflow is owner-started for one product, and passes the consistency check", () => {
  assert.ok(existsSync(WORKFLOW));
  const text = readFileSync(WORKFLOW, "utf8");
  assert.deepEqual(checkWorkflowText("build-job.yml", text), []);
  const on = text.slice(text.indexOf("\non:"), text.indexOf("\npermissions:"));
  assert.match(on, /workflow_dispatch:/);
  assert.match(on, /product:/);
  assert.doesNotMatch(on, /schedule|push:|pull_request|issue|workflow_run/);
  const top = text.slice(text.indexOf("\npermissions:"), text.indexOf("\njobs:")).trim().split("\n").slice(1).map((l) => l.trim()).filter(Boolean);
  assert.deepEqual(top, ["contents: read"]);
  assert.doesNotMatch(text, /secrets\./, "nothing secret is in GitHub");
  for (const line of text.split("\n").filter((l) => /^\s*(run:|-\s*run:)/.test(l) || /^\s{10,}\S/.test(l))) {
    assert.doesNotMatch(line, /\$\{\{\s*(inputs|github\.event|needs)/, `an input reaches a script only through env: ${line.trim()}`);
  }
});

test("model jobs run in factory-agents and cannot write; gate jobs run in factory-gate, after them, and call no model", () => {
  const text = readFileSync(WORKFLOW, "utf8");
  const jobs = [...text.matchAll(/\n {2}([a-z-]+):\n/g)].map((m) => m[1]);
  assert.deepEqual(jobs, ["tests", "merge-tests", "implementation", "merge-implementation", "own-tests", "main-tests", "finish-implementation", "ledger"]); // ledger: J-124, a locked-test change the owner approved (ADR-0028); own-tests to finish-implementation: J-251
  for (const [name, stage] of [["tests", "tests"], ["implementation", "implementation"]] as const) {
    const b = jobBlock(text, name);
    assert.match(b, /environment: factory-agents/);
    assert.match(b, new RegExp(`node src/build-job/build-cli\\.ts ${stage}\\n`));
    assert.doesNotMatch(b, /factory-gate|job-apply-cli|GATE_APP_ID|FACTORY_GATE_ROLE_ARN/);
    assert.match(b, /AWS_ROLE_ARN: \$\{\{ vars\.FACTORY_AGENT_ROLE_ARN \}\}/);
    assert.deepEqual(permissionsOf(b), ["contents: read", "id-token: write"]);
  }
  for (const [name, after] of [["merge-tests", "tests"], ["merge-implementation", "implementation"]] as const) {
    const b = jobBlock(text, name);
    assert.match(b, /environment: factory-gate/);
    assert.match(b, new RegExp(`needs: ${after}\\n`));
    assert.match(b, new RegExp(`PATCH: \\$\\{\\{ needs\\.${after}\\.outputs\\.patch \\}\\}`));
    assert.match(b, new RegExp(`needs\\.${after}\\.outputs\\.patch != ''`), "no patch, no gate job");
    assert.match(b, /node src\/gate\/job-apply-cli\.ts/);
    assert.match(b, /AWS_ROLE_ARN: \$\{\{ vars\.FACTORY_GATE_ROLE_ARN \}\}/);
    assert.doesNotMatch(b, /bedrock|FACTORY_MODEL_ID|build-cli|FACTORY_AGENT_ROLE_ARN/i, "the gate never calls a model");
    assert.deepEqual(permissionsOf(b), ["contents: read", "id-token: write"]);
  }
});

test("code is proposed only after the tests stage succeeded and its tests merged or were already there, for the same job", () => {
  const b = jobBlock(readFileSync(WORKFLOW, "utf8"), "implementation");
  assert.match(b, /needs: \[tests, merge-tests\]/);
  assert.match(b, /needs\.tests\.result == 'success'/);
  assert.match(b, /needs\.merge-tests\.result != 'failure'/);
  assert.match(b, /JOB: \$\{\{ needs\.tests\.outputs\.job \}\}/);
});

test("code whose tests were already on main is still merged: the gate job does not depend on the skipped tests merge", () => {
  // Live run 50508130972: the tests stage was skipped (tests/J-1/ already merged), so merge-tests was skipped, and
  // GitHub's default success() then skipped merge-implementation too, leaving a proposed implementation unapplied.
  const b = jobBlock(readFileSync(WORKFLOW, "utf8"), "merge-implementation");
  const condition = /\n {4}if: (.*)\n/.exec(b)?.[1] ?? "";
  assert.match(condition, /!cancelled\(\)/, "an ancestor that was skipped does not skip the gate");
  assert.match(condition, /needs\.implementation\.result == 'success'/, "the gate runs only after the implementation stage succeeded");
  assert.match(condition, /needs\.implementation\.outputs\.patch != ''/);
  assert.match(condition, /^\$\{\{ .* \}\}$/, "written as one expression, so ! is not read as YAML");
});
