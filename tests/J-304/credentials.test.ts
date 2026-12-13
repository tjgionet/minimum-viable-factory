// J-304: Credentials are scoped to the job that needs them (PRD-003, ADR-0004, ADR-0012).
// A job that can reach a model credential holds no write access, AWS access through OIDC is only for agent jobs,
// and every action, image, and package a workflow pulls in is pinned.
// These tests are locked once merged: an implementation pull request may not change them (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkWorkflowText, workflowProblems, type Problem } from "../../src/consistency/workflows.ts";
import { REPOSITORY } from "../../src/config.ts";

const GUARD = `if: github.repository == '${REPOSITORY}' && github.actor == github.repository_owner`;
const SHA = "11d5960a326750d5838078e36cf38b85af677262";
const DIGEST = "sha256:" + "a".repeat(64);

function rulesOf(problems: Problem[], ...wanted: string[]): string[] {
  return problems.map((p) => p.rule).filter((r) => wanted.length === 0 || wanted.includes(r)).sort();
}

// An owner-run workflow, so J-303's rules are satisfied and only J-304's are under test.
function workflow(top: string, jobs: string): string {
  return `on:\n  workflow_dispatch:\n${top}jobs:\n${jobs}`;
}
function job(name: string, body: string): string {
  return `  ${name}:\n    ${GUARD}\n    runs-on: ubuntu-latest\n${body}`;
}
const READ = "permissions:\n  contents: read\n";
const J304 = ["secret-and-write", "id-token-scope", "unpinned-action", "unpinned-image", "unpinned-install"];

test("a job that uses a secret may not also write", () => {
  const text = workflow(READ, job("a", "    permissions:\n      contents: write\n    env:\n      T: ${{ secrets.T }}\n"));
  const found = checkWorkflowText("w.yml", text);
  assert.deepEqual(rulesOf(found, ...J304), ["secret-and-write"]);
  assert.match(found.find((p) => p.rule === "secret-and-write")?.message ?? "", /job a/);
});

test("AWS access through OIDC counts as a credential: id-token: write plus any write is refused", () => {
  const text = workflow(READ, job("a", "    environment: factory-agents\n    permissions:\n      id-token: write\n      pull-requests: write\n"));
  assert.deepEqual(rulesOf(checkWorkflowText("w.yml", text), ...J304), ["secret-and-write"]);
});

test("a secret in the workflow's own env reaches every job", () => {
  const text = workflow(`${READ}env:\n  T: \${{ secrets.T }}\n`, job("gate", "    permissions:\n      contents: write\n"));
  assert.deepEqual(rulesOf(checkWorkflowText("w.yml", text), ...J304), ["secret-and-write"]);
});

test("write-all with a secret is refused", () => {
  const text = workflow("permissions: write-all\n", job("a", "    env:\n      T: ${{ secrets.T }}\n"));
  assert.deepEqual(rulesOf(checkWorkflowText("w.yml", text), ...J304), ["secret-and-write"]);
});

test("the split ADR-0004 asks for passes: the agent job reads, the gate job writes and holds no credential", () => {
  const text = workflow(READ,
    job("agent", "    environment: factory-agents\n    permissions:\n      contents: read\n      id-token: write\n") +
    job("gate", "    needs: agent\n    permissions:\n      contents: write\n      pull-requests: write\n"));
  assert.deepEqual(checkWorkflowText("w.yml", text), []);
});

test("id-token: write is allowed only in jobs that run in the factory-agents environment", () => {
  const without = workflow(READ, job("a", "    permissions:\n      id-token: write\n"));
  assert.deepEqual(rulesOf(checkWorkflowText("w.yml", without), ...J304), ["id-token-scope"]);
  const other = workflow(READ, job("a", "    environment: staging\n    permissions:\n      id-token: write\n"));
  assert.deepEqual(rulesOf(checkWorkflowText("w.yml", other), ...J304), ["id-token-scope"]);
  const named = workflow(READ, job("a", "    environment:\n      name: factory-agents\n    permissions:\n      id-token: write\n"));
  assert.deepEqual(rulesOf(checkWorkflowText("w.yml", named), ...J304), []);
});

test("id-token: write at the top of a workflow reaches every job, so it is refused", () => {
  const text = workflow("permissions:\n  contents: read\n  id-token: write\n", job("a", "    environment: factory-agents\n"));
  assert.deepEqual(rulesOf(checkWorkflowText("w.yml", text), ...J304), ["id-token-scope"]);
});

test("actions must be pinned to a full commit SHA", () => {
  const steps = (uses: string) => workflow(READ, job("a", `    steps:\n      - uses: ${uses}\n`));
  assert.deepEqual(rulesOf(checkWorkflowText("w.yml", steps("actions/checkout@v4")), ...J304), ["unpinned-action"]);
  assert.deepEqual(rulesOf(checkWorkflowText("w.yml", steps("actions/checkout@main")), ...J304), ["unpinned-action"]);
  assert.deepEqual(rulesOf(checkWorkflowText("w.yml", steps(`actions/checkout@${SHA.slice(0, 7)}`)), ...J304), ["unpinned-action"]);
  assert.deepEqual(rulesOf(checkWorkflowText("w.yml", steps("docker://alpine:3")), ...J304), ["unpinned-action"]);
  assert.deepEqual(checkWorkflowText("w.yml", steps(`actions/checkout@${SHA} # v4.4.0`)), []);
  assert.deepEqual(checkWorkflowText("w.yml", steps(`docker://alpine@${DIGEST}`)), []);
  assert.deepEqual(checkWorkflowText("w.yml", steps("./.github/actions/local")), []);
  const reusable = workflow(READ, `  call:\n    ${GUARD}\n    uses: someone/repo/.github/workflows/x.yml@main\n`);
  assert.deepEqual(rulesOf(checkWorkflowText("w.yml", reusable), ...J304), ["unpinned-action"]);
});

test("container and service images must be pinned to a digest", () => {
  const inline = workflow(READ, job("a", "    container: node:22\n"));
  assert.deepEqual(rulesOf(checkWorkflowText("w.yml", inline), ...J304), ["unpinned-image"]);
  const mapped = workflow(READ, job("a", "    container:\n      image: node:22\n"));
  assert.deepEqual(rulesOf(checkWorkflowText("w.yml", mapped), ...J304), ["unpinned-image"]);
  const service = workflow(READ, job("a", "    services:\n      db:\n        image: postgres:16\n"));
  assert.deepEqual(rulesOf(checkWorkflowText("w.yml", service), ...J304), ["unpinned-image"]);
  const pinned = workflow(READ, job("a", `    container: node:22@${DIGEST}\n    services:\n      db:\n        image: postgres:16@${DIGEST}\n`));
  assert.deepEqual(checkWorkflowText("w.yml", pinned), []);
});

test("packages installed in a workflow must name an exact version, or come from the lockfile", () => {
  const run = (cmd: string) => workflow(READ, job("a", `    steps:\n      - run: ${cmd}\n`));
  for (const cmd of ["npm install -g some-cli", "npm i left-pad", "npm add left-pad@^1.0.0", "npx some-tool", "pip install requests", "npm install"]) {
    assert.deepEqual(rulesOf(checkWorkflowText("w.yml", run(cmd)), ...J304), ["unpinned-install"], cmd);
  }
  for (const cmd of ["npm ci", "npm ci --ignore-scripts", "npm install -g some-cli@1.2.3", "npx some-tool@4.5.6 --help", "pip install requests==2.32.3", "npm test"]) {
    assert.deepEqual(rulesOf(checkWorkflowText("w.yml", run(cmd)), ...J304), [], cmd);
  }
  const block = workflow(READ, job("a", "    steps:\n      - run: |\n          echo setup\n          npm install -g some-cli\n"));
  assert.deepEqual(rulesOf(checkWorkflowText("w.yml", block), ...J304), ["unpinned-install"]);
});

test("this repository's own workflows follow J-304's rules too", () => {
  assert.deepEqual(rulesOf(workflowProblems(".github/workflows"), ...J304), []);
});
