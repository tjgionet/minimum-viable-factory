// J-107 (ADR-0029): the record of a piece of an agent's work, in a product's records: which agent version did it, for
// which jobs, and what it was (a pull request, a review). It is an exploration node with no edges, so it changes
// neither proof nor the frontier; a later evaluation reads it to find what each version did.
// Tests: tests/J-107/agent-version.test.ts.
import { randomUUID } from "node:crypto";
import type { GraphStore } from "./graph-store.ts";
import { isAgentRole, type AgentRole } from "../run/agent-version.ts";
import { plainPath } from "../build-job/job-patch.ts";

export const AGENT_WORK_RECORD = "agent-work";
const HEX = /^[0-9a-f]{64}$/;
const JOB_ID = /^J-[0-9]{1,6}$/;
const MAX_WHAT = 500;
/** The most paths one record of a builder's reads lists (J-113, ADR-0031 point 7). */
export const MAX_READS = 200;

/** reads: the paths a builder read with read_files, when it was recorded with them (J-113). */
export interface AgentWork { role: AgentRole; agentVersion: string; jobs: string[]; what: string; at: string; reads?: string[] }

/** Writes one record of an agent's work and returns its ID. Throws on a bad record, writing nothing. */
export async function recordAgentWork(store: GraphStore, w: { role: AgentRole; agentVersion: string; jobs: readonly string[]; what: string; at: Date; reads?: readonly string[] }): Promise<string> {
  if (!isAgentRole(w.role)) throw new Error(`${JSON.stringify(w.role)} is not one of the factory's agents`);
  if (!HEX.test(w.agentVersion)) throw new Error("an agent version is 64 lowercase hex characters");
  if (w.jobs.length === 0 || !w.jobs.every((j) => JOB_ID.test(j))) throw new Error("a record of agent work names one or more job IDs");
  if (w.what.trim() === "" || w.what.length > MAX_WHAT || /[\u0000-\u001f\u007f]/.test(w.what)) {
    throw new Error(`what the work was is one line of at most ${MAX_WHAT} characters`);
  }
  if (w.reads !== undefined) {
    if (!w.reads.every((p) => typeof p === "string" && plainPath(p))) throw new Error("the paths read are plain repository paths");
    if (new Set(w.reads).size !== w.reads.length) throw new Error("a path read is listed twice");
    if (w.reads.length > MAX_READS) throw new Error(`a record lists at most ${MAX_READS} paths read`);
  }
  const id = randomUUID();
  await store.addNode({
    id, graph: "exploration", kind: AGENT_WORK_RECORD, title: `${w.role} ${w.agentVersion.slice(0, 12)}: ${w.what}`,
    payload: { role: w.role, agentVersion: w.agentVersion, jobs: [...w.jobs], what: w.what, at: w.at.toISOString(), ...(w.reads === undefined ? {} : { reads: [...w.reads] }) },
  });
  return id;
}

/** Every record of agent work in the store, in the order written. */
export async function agentWork(store: GraphStore): Promise<AgentWork[]> {
  const out: AgentWork[] = [];
  for (const n of await store.listNodes({ graph: "exploration" })) {
    if (n.kind !== AGENT_WORK_RECORD) continue;
    const p = n.payload ?? {};
    out.push({
      role: p["role"] as AgentRole, agentVersion: p["agentVersion"] as string, jobs: p["jobs"] as string[], what: p["what"] as string, at: p["at"] as string,
      ...(Array.isArray(p["reads"]) ? { reads: p["reads"] as string[] } : {}),
    });
  }
  return out;
}
