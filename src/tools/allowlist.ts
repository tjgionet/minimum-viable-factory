// Each role runs with an explicit tool allowlist and no MCP servers (PRD-003 J-302; ADR-0007 point 2; kit H2).
// A call is checked against its role's list before it runs. A refused call changes nothing, and it is recorded
// as a finding and escalated (ADR-0007 point 4; J-503 trigger untrusted-request).
// Running a project's test or build command is allowed only through run_project_command, which the runner limits to
// the project's own scripts; this module does not run commands. The allowlist itself is a protected file.
import { randomUUID } from "node:crypto";
import type { GraphStore } from "../store/graph-store.ts";
import { escalate, type IssueClient } from "../escalation/escalation.ts";

export const ALLOWLIST = {
  worker: ["read_file", "edit_file", "run_project_command"],
  reviewer: ["read_file"],
  "product-owner": ["read_file", "write_draft"],
} as const;

export type Role = keyof typeof ALLOWLIST;

export interface ToolCall {
  role: string;
  tool: string;
  jobId: string;
}

export type Verdict = { allowed: true } | { allowed: false; reason: string };

/** Checks one call. Anything not on the role's list is refused, including MCP tools and unknown roles. */
export function checkToolCall(call: { role: string; tool: string }): Verdict {
  if (!Object.prototype.hasOwnProperty.call(ALLOWLIST, call.role)) {
    return { allowed: false, reason: `unknown role ${call.role}` };
  }
  const allowed = (ALLOWLIST[call.role as Role] as readonly string[]).includes(call.tool);
  return allowed ? { allowed: true } : { allowed: false, reason: `${call.tool} is not on the ${call.role} allowlist` };
}

/**
 * Enforces the allowlist for one call. A refused call is recorded as a finding in the exploration graph and
 * escalated to the owner. Returns the verdict; the caller must not run the tool when it is refused.
 */
export async function enforceToolCall(
  call: ToolCall,
  store: GraphStore,
  issues: IssueClient,
  ctx: { now: Date },
): Promise<Verdict> {
  const verdict = checkToolCall(call);
  if (verdict.allowed) return verdict;

  const findingId = randomUUID();
  await store.addNode({
    id: findingId,
    graph: "exploration",
    kind: "finding",
    title: `Refused tool call for ${call.jobId}: ${verdict.reason}`,
    payload: { jobId: call.jobId, role: call.role, tool: call.tool, reason: verdict.reason },
  });
  await escalate(store, issues, {
    trigger: "untrusted-request",
    jobId: call.jobId,
    summary: `A ${call.role} call to ${call.tool} was refused by its allowlist.`,
    evidence: [`finding ${findingId}`, verdict.reason],
    decision: "Decide whether this role should have this tool. No change has been made.",
  }, ctx);
  return verdict;
}
