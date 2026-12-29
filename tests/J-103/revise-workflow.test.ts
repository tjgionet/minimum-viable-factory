// J-103: the workflow in which the product owner revises challenged jobs' criteria and the gate applies the revision
// (ADR-0002, ADR-0004, ADR-0012, ADR-0022, ADR-0023).
//   - revise (factory-agents): the product owner's model call; it hands on the checked revision as the output
//     "revision" and writes nothing.
//   - apply (factory-gate): runs after it, only with a revision; the gate checks it again, applies it as a pull
//     request in the product repository and merges it. It calls no model.
// Every job is the owner's only, reads this repository only, signs in to AWS only through its own environment's role,
// takes its inputs only through env, and the workflow passes the consistency check.
// Locked once merged: an implementation pull request may not change it (ADR-0005).
//
// The implementation is .github/workflows/product-owner-revise.yml, run as:
//   node src/product-owner/revise-cli.ts "$OUTCOME"   (output revision)
//   node src/gate/revision-apply-cli.ts               (REVISION)
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { checkWorkflowText } from "../../src/consistency/workflows.ts";

const NAME = "product-owner-revise.yml";
const TEXT = readFileSync(new URL(`../../.github/workflows/${NAME}`, import.meta.url), "utf8");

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

function jobsOf(text: string): string[] {
  return [...text.slice(text.indexOf("\njobs:")).matchAll(/\n {2}([a-z-]+):\n/g)].map((m) => m[1]!);
}

test("the revision workflow passes the consistency check, is the owner's only, and takes inputs only through env", () => {
  assert.deepEqual(checkWorkflowText(NAME, TEXT), []);
  const on = TEXT.slice(TEXT.indexOf("\non:"), TEXT.indexOf("\npermissions:"));
  assert.match(on, /workflow_dispatch:/);
  assert.doesNotMatch(on, /schedule|push:|pull_request|issue|workflow_run/);
  const top = TEXT.slice(TEXT.indexOf("\npermissions:"), TEXT.indexOf("\njobs:")).trim().split("\n").slice(1).map((l) => l.trim()).filter(Boolean);
  assert.deepEqual(top, ["contents: read"]);
  assert.doesNotMatch(TEXT, /secrets\./, "nothing secret is in GitHub");
  for (const line of TEXT.split("\n").filter((l) => /^\s*(run:|-\s*run:)/.test(l) || /^\s{10,}\S/.test(l))) {
    assert.doesNotMatch(line, /\$\{\{\s*(inputs|github\.event|needs)/, `an input reaches a script only through env: ${line.trim()}`);
  }
  assert.deepEqual(jobsOf(TEXT), ["revise", "apply", "settle", "ledger"]); // settle: J-236; ledger: J-124, a locked-test change the owner approved (ADR-0028)
  for (const job of jobsOf(TEXT)) {
    const b = jobBlock(TEXT, job);
    assert.match(b, /if: github\.repository == 'tjgionet\/minimum-viable-factory' && github\.actor == github\.repository_owner/, `${job} is the owner's only`);
    // Changed 2026-12-24 with the owner's yes (ADR-0041): J-404's ledger jobs read the run's trace artifacts.
    assert.deepEqual(permissionsOf(b), job === "ledger" ? ["actions: read", "contents: read", "id-token: write"] : ["contents: read", "id-token: write"], job);
    assert.match(b, /persist-credentials: false/, job);
    assert.match(b, /rm -f "\$AWS_WEB_IDENTITY_TOKEN_FILE"/, job);
  }
});

test("the model job hands on its revision, and the gate's job applies it and calls no model", () => {
  const revise = jobBlock(TEXT, "revise");
  assert.match(revise, /environment: factory-agents/);
  assert.match(revise, /AWS_ROLE_ARN: \$\{\{ vars\.FACTORY_AGENT_ROLE_ARN \}\}/);
  assert.match(revise, /OUTCOME: \$\{\{ inputs\.outcome \}\}/);
  assert.match(revise, /revision: \$\{\{ steps\.revise\.outputs\.revision \}\}/);
  assert.match(revise, /id: revise\n\s+run: node src\/product-owner\/revise-cli\.ts "\$OUTCOME"\n/);
  assert.doesNotMatch(revise, /factory-gate|revision-apply-cli|GATE_APP_ID|FACTORY_GATE_ROLE_ARN/, "the model job never holds the gate's role");

  const apply = jobBlock(TEXT, "apply");
  assert.match(apply, /environment: factory-gate/);
  assert.match(apply, /needs: revise\n/);
  assert.match(apply, /needs\.revise\.outputs\.revision != ''/);
  assert.match(apply, /REVISION: \$\{\{ needs\.revise\.outputs\.revision \}\}/);
  assert.match(apply, /AWS_ROLE_ARN: \$\{\{ vars\.FACTORY_GATE_ROLE_ARN \}\}/);
  assert.match(apply, /GATE_APP_ID: \$\{\{ vars\.FACTORY_GATE_APP_ID \}\}/);
  assert.match(apply, /run: node src\/gate\/revision-apply-cli\.ts\n/);
  assert.doesNotMatch(apply, /bedrock|FACTORY_MODEL_ID|revise-cli|FACTORY_AGENT_ROLE_ARN|inputs\./i, "the gate never calls a model");
});
