// J-205: No model is ever the only thing between work and main (PRD-002, ADR-0004).
// A job that can reach a model can never write: not with an explicit grant, not through the token's invisible
// default, not because it sits in the agents' environment. Merging and marking proven are done only by the gate's
// code.
// Locked once merged: an implementation pull request may not change it (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { checkWorkflowText, workflowProblems } from "../../src/consistency/workflows.ts";
import { REPOSITORY } from "../../src/config.ts";

const RULE = "model-job-can-write";
const GUARD = `if: github.repository == '${REPOSITORY}' && github.actor == github.repository_owner`;

function workflow(top: string, jobs: string): string {
  return `on:\n  workflow_dispatch:\n${top}jobs:\n${jobs}`;
}
function job(name: string, body: string): string {
  return `  ${name}:\n    ${GUARD}\n    runs-on: ubuntu-latest\n${body}    steps:\n      - run: echo hi\n`;
}
function flagged(text: string): string[] {
  return checkWorkflowText("w.yml", text).filter((p) => p.rule === RULE).map((p) => p.message);
}

// The PRD-002 test for J-205.
test("a job that reaches the model through AWS and has contents: write fails the check", () => {
  const text = workflow("permissions:\n  contents: read\n", job("agent",
    "    environment: factory-agents\n    permissions:\n      id-token: write\n      contents: write\n"));
  const found = flagged(text);
  assert.equal(found.length, 1);
  assert.match(found[0]!, /job agent/);
});

test("a job that reaches the model through a secret and has contents: write fails the check", () => {
  const text = workflow("permissions:\n  contents: read\n", job("agent",
    "    permissions:\n      contents: write\n    env:\n      ANTHROPIC_API_KEY: ${{ secrets.ANTHROPIC_API_KEY }}\n"));
  assert.equal(flagged(text).length, 1);
});

test("every kind of write counts, not only contents", () => {
  for (const scope of ["contents", "pull-requests", "actions", "checks", "issues", "statuses", "deployments", "packages"]) {
    const text = workflow("permissions:\n  contents: read\n", job("agent",
      `    environment: factory-agents\n    permissions:\n      id-token: write\n      ${scope}: write\n`));
    assert.equal(flagged(text).length, 1, scope);
  }
  const all = workflow("", job("agent", "    environment: factory-agents\n    permissions: write-all\n"));
  assert.equal(flagged(all).length, 1, "write-all");
});

test("a write granted at the top of the workflow reaches a model job that declares no permissions of its own", () => {
  const text = workflow("permissions:\n  contents: write\n", job("agent",
    "    env:\n      KEY: ${{ secrets.ANTHROPIC_API_KEY }}\n"));
  assert.equal(flagged(text).length, 1);
});

test("a model job whose permissions are not declared anywhere fails closed: the default token may write", () => {
  const text = workflow("", job("agent", "    env:\n      KEY: ${{ secrets.ANTHROPIC_API_KEY }}\n"));
  assert.equal(flagged(text).length, 1);
});

test("any job in the agents' environment counts as reaching the model, even without id-token or a secret", () => {
  const text = workflow("permissions:\n  contents: read\n", job("agent",
    "    environment: factory-agents\n    permissions:\n      contents: write\n"));
  assert.equal(flagged(text).length, 1);
  const named = workflow("permissions:\n  contents: read\n", job("agent",
    "    environment:\n      name: factory-agents\n    permissions:\n      contents: write\n"));
  assert.equal(flagged(named).length, 1, "the environment written as a map");
});

test("a read-only model job passes", () => {
  for (const perms of ["    permissions:\n      id-token: write\n      contents: read\n", "    permissions:\n      id-token: write\n"]) {
    const text = workflow("permissions:\n  contents: read\n", job("agent", `    environment: factory-agents\n${perms}`));
    assert.deepEqual(flagged(text), []);
  }
  const secret = workflow("permissions: read-all\n", job("agent", "    env:\n      KEY: ${{ secrets.ANTHROPIC_API_KEY }}\n"));
  assert.deepEqual(flagged(secret), []);
});

test("the gate split passes: a read-only model job, and a separate writing job with no model access", () => {
  const text = workflow("permissions:\n  contents: read\n",
    job("worker", "    environment: factory-agents\n    permissions:\n      id-token: write\n      contents: read\n") +
    job("gate", "    needs: worker\n    permissions:\n      contents: write\n      pull-requests: write\n"));
  assert.deepEqual(flagged(text), []);
});

test("this repository's own workflows give no model job write access", () => {
  const folder = new URL("../../.github/workflows", import.meta.url).pathname;
  assert.deepEqual(workflowProblems(folder).filter((p) => p.rule === RULE), []);
});

const ROOT = new URL("../../", import.meta.url).pathname;

function sourceFiles(dir: string): string[] {
  return readdirSync(join(ROOT, dir), { withFileTypes: true, recursive: true })
    .filter((e) => e.isFile() && e.name.endsWith(".ts"))
    .map((e) => relative(ROOT, join(e.parentPath, e.name)));
}

// A line that runs git or gh with push or merge, or names GitHub's merge API.
const MERGES = (line: string) =>
  (/["'`](git|gh)["'`]|\b(git|gh)\s*\(/.test(line) && /["'`](push|merge)["'`]/.test(line)) || /["'`][^"'`]*\/merges?["'`/]/.test(line);
// A line that sets a node's status to proven.
const MARKS_PROVEN = (line: string) => /setStatus\s*\(/.test(line) && /["'`]proven["'`]/.test(line);

test("only the gate merges or pushes, and nothing marks a job proven outside the gate", () => {
  const offenders: string[] = [];
  for (const f of sourceFiles("src")) {
    if (f.startsWith("src/gate/")) continue;
    readFileSync(join(ROOT, f), "utf8").split("\n").forEach((line, i) => {
      if (MERGES(line) || MARKS_PROVEN(line)) offenders.push(`${f}:${i + 1}`);
    });
  }
  assert.deepEqual(offenders, []);
});

test("the merge and proven detectors catch the ways the call is written", () => {
  for (const line of [
    `execFileSync("git", ["push", "origin", "main"])`,
    `git(cwd, "merge", "--ff-only", branch)`,
    `run("gh", ["pr", "merge", "17"])`,
    "await fetch(`${api}/repos/${repo}/pulls/${n}/merge`, { method: \"PUT\" })",
    `await gh("api", "-X", "POST", "repos/o/r/merges")`,
  ]) assert.ok(MERGES(line), line);
  assert.ok(MARKS_PROVEN(`await store.setStatus(jobId, "proven")`));
  for (const line of [`new Set(["schedule", "workflow_dispatch", "push"])`, `const merged = a.concat(b)`, `git(cwd, "apply", file)`]) {
    assert.ok(!MERGES(line), line);
  }
  assert.ok(!MARKS_PROVEN(`await store.setStatus(id, "superseded")`));
});
