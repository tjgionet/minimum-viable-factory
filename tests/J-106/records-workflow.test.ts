// J-106 with J-103 and J-202: the workflows that write a product's records (ADR-0002, ADR-0004, ADR-0012, ADR-0022,
// ADR-0023). Only the gate writes them, in factory-gate; a model job never does.
//   - Reviewer: the review job (factory-agents) makes the model call and hands on its result as the output "review";
//     the record job (factory-gate) runs after it, only with a review, and records it. It calls no model.
//   - Product records: owner-started, one gate job (factory-gate) for two actions, evidence and dismiss. It calls no
//     model. Its inputs reach the script only through env, never written into a command.
// Every job is the owner's only, reads this repository only, and passes the consistency check.
// Locked once merged: an implementation pull request may not change it (ADR-0005).
//
// The implementation is .github/workflows/reviewer.yml and .github/workflows/product-records.yml, run as:
//   node src/reviewer/review-cli.ts "$OUTCOME"      (output review)
//   node src/gate/records-cli.ts review             (REVIEW)
//   node src/gate/records-cli.ts "$ACTION"          (evidence: PRODUCT, PR, JOB; dismiss: PRODUCT, CHALLENGE, REASON)
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { checkWorkflowText } from "../../src/consistency/workflows.ts";

const read = (name: string) => readFileSync(new URL(`../../.github/workflows/${name}`, import.meta.url), "utf8");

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

function commonChecks(name: string, text: string) {
  assert.deepEqual(checkWorkflowText(name, text), [], name);
  const on = text.slice(text.indexOf("\non:"), text.indexOf("\npermissions:"));
  assert.match(on, /workflow_dispatch:/);
  assert.doesNotMatch(on, /schedule|push:|pull_request|issue|workflow_run/);
  const top = text.slice(text.indexOf("\npermissions:"), text.indexOf("\njobs:")).trim().split("\n").slice(1).map((l) => l.trim()).filter(Boolean);
  assert.deepEqual(top, ["contents: read"]);
  assert.doesNotMatch(text, /secrets\./, "nothing secret is in GitHub");
  for (const line of text.split("\n").filter((l) => /^\s*(run:|-\s*run:)/.test(l) || /^\s{10,}\S/.test(l))) {
    assert.doesNotMatch(line, /\$\{\{\s*(inputs|github\.event|needs)/, `an input reaches a script only through env: ${line.trim()}`);
  }
  for (const job of jobsOf(text)) {
    const b = jobBlock(text, job);
    assert.match(b, /if: github\.repository == 'tjgionet\/minimum-viable-factory' && github\.actor == github\.repository_owner/, `${name} ${job} is the owner's only`);
    // Changed 2026-12-24 with the owner's yes (ADR-0041): J-404's ledger jobs read the run's trace artifacts.
    assert.deepEqual(permissionsOf(b), job === "ledger" ? ["actions: read", "contents: read", "id-token: write"] : ["contents: read", "id-token: write"], `${name} ${job}`);
  }
}

test("the reviewer's model job hands on its review, and the gate's job records it", () => {
  const text = read("reviewer.yml");
  commonChecks("reviewer.yml", text);
  assert.deepEqual(jobsOf(text), ["review", "record", "ledger"]); // ledger: J-124, a locked-test change the owner approved (ADR-0028)

  const review = jobBlock(text, "review");
  assert.match(review, /environment: factory-agents/);
  assert.match(review, /review: \$\{\{ steps\.review\.outputs\.review \}\}/);
  assert.match(review, /id: review\n\s+run: node src\/reviewer\/review-cli\.ts "\$OUTCOME"/);
  assert.doesNotMatch(review, /factory-gate|records-cli|GATE_APP_ID|FACTORY_GATE_ROLE_ARN/);

  const record = jobBlock(text, "record");
  assert.match(record, /environment: factory-gate/);
  assert.match(record, /needs: review\n/);
  assert.match(record, /needs\.review\.outputs\.review != ''/);
  assert.match(record, /REVIEW: \$\{\{ needs\.review\.outputs\.review \}\}/);
  assert.match(record, /AWS_ROLE_ARN: \$\{\{ vars\.FACTORY_GATE_ROLE_ARN \}\}/);
  assert.match(record, /node src\/gate\/records-cli\.ts review\n/);
  assert.doesNotMatch(record, /bedrock|FACTORY_MODEL_ID|review-cli|FACTORY_AGENT_ROLE_ARN/i, "the gate never calls a model");
});

test("the owner's records workflow runs one gate job for evidence and dismissals, with inputs only through env", () => {
  const text = read("product-records.yml");
  commonChecks("product-records.yml", text);
  assert.deepEqual(jobsOf(text), ["gate"]);
  const on = text.slice(text.indexOf("\non:"), text.indexOf("\npermissions:"));
  for (const input of ["action", "product", "pr", "job", "challenge", "reason"]) assert.match(on, new RegExp(`\\n {6}${input}:\\n`), input);
  assert.match(on, /type: choice\n\s+options:\n\s+- evidence\n\s+- dismiss\n/);

  const gate = jobBlock(text, "gate");
  assert.match(gate, /environment: factory-gate/);
  assert.match(gate, /AWS_ROLE_ARN: \$\{\{ vars\.FACTORY_GATE_ROLE_ARN \}\}/);
  for (const [env, input] of [["ACTION", "action"], ["PRODUCT", "product"], ["PR", "pr"], ["JOB", "job"], ["CHALLENGE", "challenge"], ["REASON", "reason"]]) {
    assert.match(gate, new RegExp(`\\n {6}${env}: \\$\\{\\{ inputs\\.${input} \\}\\}\\n`), env);
  }
  assert.match(gate, /run: node src\/gate\/records-cli\.ts "\$ACTION"\n/);
  assert.doesNotMatch(gate, /bedrock|FACTORY_MODEL_ID|FACTORY_AGENT_ROLE_ARN|factory-agents/i, "the gate never calls a model");
});
