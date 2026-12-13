// J-303: Only the owner can start anything (PRD-003, ADR-0002 rules 2 and 3).
// These tests are locked once merged: an implementation pull request may not change them (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { checkWorkflowText, workflowProblems, type Problem } from "../../src/consistency/workflows.ts";
import { REPOSITORY } from "../../src/config.ts";

const GUARD = `if: github.repository == '${REPOSITORY}' && github.actor == github.repository_owner`;

function rules(problems: Problem[]): string[] {
  return problems.map((p) => p.rule).sort();
}

// A harmless job body: read-only, no secrets.
const READ_ONLY = `permissions:
  contents: read
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - run: echo test
`;

const PUBLIC_TRIGGERS = [
  "pull_request_target", "issues", "issue_comment", "discussion", "discussion_comment", "fork", "watch",
  "pull_request_review", "pull_request_review_comment", "workflow_run", "repository_dispatch",
  "check_run", "check_suite", "status", "label", "milestone",
];

test("every event a stranger can cause is refused, whatever the workflow does", () => {
  for (const event of PUBLIC_TRIGGERS) {
    const found = checkWorkflowText("w.yml", `on:\n  ${event}:\n${READ_ONLY}`);
    assert.ok(found.some((p) => p.rule === "public-trigger" && p.message.includes(event)), `${event} was not refused`);
  }
});

test("public triggers are found in every way YAML can write the on: key", () => {
  assert.deepEqual(rules(checkWorkflowText("a.yml", `on: issues\n${READ_ONLY}`)), ["public-trigger"]);
  assert.deepEqual(rules(checkWorkflowText("b.yml", `on: [push, issue_comment]\n${READ_ONLY}`)), ["public-trigger"]);
  assert.deepEqual(rules(checkWorkflowText("c.yml", `on:\n  - push\n  - fork\n${READ_ONLY}`)), ["public-trigger"]);
  assert.deepEqual(rules(checkWorkflowText("d.yml", `"on":\n  pull_request_target:\n    branches: [main]\n${READ_ONLY}`)), ["public-trigger"]);
  assert.deepEqual(rules(checkWorkflowText("e.yml", `'on': [watch]\n${READ_ONLY}`)), ["public-trigger"]);
});

test("a read-only workflow with no secrets may run on pull requests and pushes", () => {
  assert.deepEqual(checkWorkflowText("ci.yml", `on:\n  pull_request:\n  push:\n    branches: [main]\n${READ_ONLY}`), []);
});

test("a workflow that uses a secret may run only on schedule, workflow_dispatch, or push", () => {
  const text = `on:\n  pull_request:\npermissions:\n  contents: read\njobs:\n  a:\n    ${GUARD}\n    runs-on: ubuntu-latest\n    env:\n      T: \${{ secrets.T }}\n`;
  const found = checkWorkflowText("w.yml", text);
  assert.ok(found.some((p) => p.rule === "privileged-trigger" && p.message.includes("pull_request")));
});

test("write access, write-all, and id-token: write each make a workflow privileged", () => {
  const variants = [
    "permissions:\n  contents: write\n",
    "permissions: write-all\n",
    "permissions:\n  contents: read\n  id-token: write\n",
  ];
  for (const perms of variants) {
    const text = `on:\n  pull_request:\n${perms}jobs:\n  a:\n    ${GUARD}\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo\n`;
    assert.ok(rules(checkWorkflowText("w.yml", text)).includes("privileged-trigger"), `not privileged: ${perms}`);
  }
});

test("a workflow that declares no permissions is treated as privileged, because the default is not visible to code", () => {
  const text = `on:\n  pull_request:\njobs:\n  a:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo\n`;
  assert.ok(rules(checkWorkflowText("w.yml", text)).includes("privileged-trigger"));
});

test("every job in a privileged workflow needs the owner guard", () => {
  const job = (guard: string) =>
    `on:\n  workflow_dispatch:\n  schedule:\n    - cron: "0 6 * * 1"\npermissions:\n  contents: read\njobs:\n  a:\n${guard}    runs-on: ubuntu-latest\n    env:\n      T: \${{ secrets.T }}\n`;
  assert.deepEqual(rules(checkWorkflowText("w.yml", job(""))), ["missing-owner-guard"]);
  assert.deepEqual(rules(checkWorkflowText("w.yml", job("    if: github.actor == github.repository_owner\n"))), ["missing-owner-guard"]);
  assert.deepEqual(rules(checkWorkflowText("w.yml", job(`    if: github.repository == '${REPOSITORY}'\n`))), ["missing-owner-guard"]);
  assert.deepEqual(rules(checkWorkflowText("w.yml", job("    if: github.repository == 'someone/else' && github.actor == github.repository_owner\n"))), ["missing-owner-guard"]);
  assert.deepEqual(checkWorkflowText("w.yml", job(`    ${GUARD}\n`)), []);
  assert.deepEqual(checkWorkflowText("w.yml", job(`    if: \${{ github.repository == '${REPOSITORY}' && github.actor == github.repository_owner }}\n`)), []);
});

test("a guard written in a form the check cannot read fails closed", () => {
  const text = `on:\n  workflow_dispatch:\npermissions:\n  contents: write\njobs:\n  a:\n    if: >-\n      github.repository == '${REPOSITORY}' && github.actor == github.repository_owner\n    runs-on: ubuntu-latest\n`;
  assert.deepEqual(rules(checkWorkflowText("w.yml", text)), ["missing-owner-guard"]);
});

test("words in comments never count as secrets, triggers, or permissions", () => {
  const text = `on:\n  pull_request:   # never issues or pull_request_target\npermissions:\n  contents: read  # no secrets. here; not write\njobs:\n  test:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo  # secrets.NOPE\n`;
  assert.deepEqual(checkWorkflowText("ci.yml", text), []);
});

test("problems name the file, and the scan reads every workflow in a folder", () => {
  const dir = mkdtempSync(join(tmpdir(), "j303-"));
  writeFileSync(join(dir, "good.yml"), `on:\n  push:\n${READ_ONLY}`);
  writeFileSync(join(dir, "bad.yaml"), `on:\n  issues:\n${READ_ONLY}`);
  const found = workflowProblems(dir);
  assert.equal(found.length, 1);
  assert.equal(found[0]?.file, "bad.yaml");
  assert.deepEqual(workflowProblems(join(dir, "missing")), []);
});

test("the command-line check exits 1 on a problem and 0 when every workflow follows the rules", () => {
  const dir = mkdtempSync(join(tmpdir(), "j303-cli-"));
  mkdirSync(join(dir, "ok"));
  writeFileSync(join(dir, "ok", "ci.yml"), `on:\n  push:\n${READ_ONLY}`);
  mkdirSync(join(dir, "bad"));
  writeFileSync(join(dir, "bad", "w.yml"), `on:\n  issue_comment:\n${READ_ONLY}`);
  const run = (folder: string) => spawnSync(process.execPath, ["src/consistency/cli.ts", folder], { encoding: "utf8" });
  assert.equal(run(join(dir, "ok")).status, 0);
  const bad = run(join(dir, "bad"));
  assert.equal(bad.status, 1);
  assert.match(bad.stdout + bad.stderr, /issue_comment/);
});

test("this repository's own workflows follow the rules", () => {
  assert.deepEqual(workflowProblems(".github/workflows"), []);
});
