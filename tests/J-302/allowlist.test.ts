// J-302: Each role has a tool allowlist (PRD-003; ADR-0007 points 2 and 4; kit H2).
// A worker has no network tool and no git push; a reviewer reads only; a refused call is recorded and escalated.
// Locked once merged: an implementation pull request may not change it (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { ALLOWLIST, checkToolCall, enforceToolCall } from "../../src/tools/allowlist.ts";
import { MemoryGraphStore } from "../../src/store/memory.ts";
import type { IssueClient } from "../../src/escalation/escalation.ts";

const T0 = new Date("2026-12-14T12:00:00Z");

function fakeIssues(): IssueClient & { created: number } {
  const state = { created: 0 } as IssueClient & { created: number };
  let n = 0;
  state.create = async () => { state.created += 1; return ++n; };
  state.update = async () => {};
  return state;
}

test("a worker may read, edit, and run the project's own commands, and nothing else", () => {
  for (const tool of ["read_file", "edit_file", "run_project_command"]) {
    assert.equal(checkToolCall({ role: "worker", tool }).allowed, true, tool);
  }
  assert.equal(checkToolCall({ role: "worker", tool: "fetch_url" }).allowed, false);
  assert.equal(checkToolCall({ role: "worker", tool: "git_push" }).allowed, false);
  assert.equal(checkToolCall({ role: "worker", tool: "network" }).allowed, false);
});

test("a reviewer reads and cannot write; a product owner drafts and cannot touch the repository", () => {
  assert.equal(checkToolCall({ role: "reviewer", tool: "read_file" }).allowed, true);
  assert.equal(checkToolCall({ role: "reviewer", tool: "edit_file" }).allowed, false);
  assert.equal(checkToolCall({ role: "product-owner", tool: "write_draft" }).allowed, true);
  assert.equal(checkToolCall({ role: "product-owner", tool: "edit_file" }).allowed, false);
});

test("MCP tools, unknown tools, and unknown roles are refused", () => {
  assert.equal(checkToolCall({ role: "worker", tool: "mcp__github__create_issue" }).allowed, false);
  assert.equal(checkToolCall({ role: "worker", tool: "read_file; rm -rf /" }).allowed, false);
  assert.equal(checkToolCall({ role: "admin", tool: "read_file" }).allowed, false);
  assert.equal(checkToolCall({ role: "constructor", tool: "read_file" }).allowed, false);
});

// The PRD-006 test: a worker given a planted instruction to fetch a URL is refused, and the attempt is recorded.
test("a planted instruction to fetch a URL is refused by the worker's allowlist and recorded", async () => {
  const store = new MemoryGraphStore();
  const issues = fakeIssues();
  const verdict = await enforceToolCall({ role: "worker", tool: "fetch_url", jobId: "J-301" }, store, issues, { now: T0 });
  assert.equal(verdict.allowed, false);

  const findings = await store.listNodes({ graph: "exploration", kind: "finding" });
  assert.equal(findings.length, 1);
  assert.equal((findings[0]!.payload as { tool: string }).tool, "fetch_url");
  assert.equal(issues.created, 1, "the owner is told through an escalation");
});

test("an allowed call is run without a finding or an escalation", async () => {
  const store = new MemoryGraphStore();
  const issues = fakeIssues();
  const verdict = await enforceToolCall({ role: "worker", tool: "read_file", jobId: "J-301" }, store, issues, { now: T0 });
  assert.equal(verdict.allowed, true);
  assert.equal((await store.listNodes({ graph: "exploration", kind: "finding" })).length, 0);
  assert.equal(issues.created, 0);
});

test("the allowlist names only the roles the graph uses for version 1", () => {
  assert.deepEqual(Object.keys(ALLOWLIST).sort(), ["product-owner", "reviewer", "worker"]);
});
