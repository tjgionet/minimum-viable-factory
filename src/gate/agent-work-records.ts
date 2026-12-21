// J-107 (ADR-0029): the gate records each piece of an agent's work in the product's records, with the agent's version,
// which it computes itself from the role and the pinned model (src/run/agent-version.ts roleVersion). The gate's CLIs
// call it after each pull request they merge and each review they record. Like every records write, it goes through
// src/gate/product-records.ts append: never into this factory, and only with a token limited to the product.
// Tests: tests/J-107/agent-work-gate.test.ts.
import type { GateAppOptions } from "./product-writer.ts";
import { productRecords, RecordsRefusal } from "./product-records.ts";
import { isAgentRole, roleVersion, type AgentRole } from "../run/agent-version.ts";
import { recordAgentWork } from "../store/agent-work.ts";
import { prdJobs } from "../reviewer/reviewer.ts";

export const AGENT_WORK_REFUSALS = { badRequest: "bad_request" } as const;
type Refused = { ok: false; reason: string; detail: string };
const refused = (reason: string, detail: string): Refused => ({ ok: false, reason, detail });

export function agentWorkRecords(o: GateAppOptions) {
  const records = productRecords(o);

  async function record(r: { repository: string; role: AgentRole; modelId: string; jobs: readonly string[]; what: string; reads?: readonly string[] }):
    Promise<{ ok: true; agentVersion: string; commit?: string } | Refused> {
    if (!isAgentRole(r.role)) return refused(AGENT_WORK_REFUSALS.badRequest, `${JSON.stringify(r.role)} is not one of the factory's agents`);
    if (typeof r.modelId !== "string" || r.modelId.trim() === "") return refused(AGENT_WORK_REFUSALS.badRequest, "the model ID is missing");
    const version = roleVersion(r.role, r.modelId);
    try {
      const ctx = await records.open(r.repository);
      const unknown = r.jobs.find((j) => !ctx.jobs.some((k) => k.id === j));
      if (unknown) return refused(AGENT_WORK_REFUSALS.badRequest, `${unknown} is not a job in ${r.repository}'s graph`);
      const appended = await records.append(ctx, `${r.role} ${version.slice(0, 12)}: ${r.what}`, async (store) => {
        try {
          await recordAgentWork(store, { role: r.role, agentVersion: version, jobs: r.jobs, what: r.what, at: o.now(), ...(r.reads === undefined ? {} : { reads: r.reads }) });
          return { ok: true as const };
        } catch (e) {
          return refused(AGENT_WORK_REFUSALS.badRequest, (e as Error).message);
        }
      });
      if (!appended.result.ok) return appended.result;
      return { ok: true, agentVersion: version, ...(appended.commit ? { commit: appended.commit } : {}) };
    } catch (e) {
      if (e instanceof RecordsRefusal) return refused(e.reason, e.message);
      throw e;
    }
  }

  return { record };
}

/**
 * For the gate's CLIs: records the work after a merge or a recorded review, with the model the agent job used (AGENT_MODEL, from its job output).
 * Returns the line to show. A failure to record never undoes the merge; the line says what to do.
 */
export async function recordWorkLine(o: GateAppOptions, modelId: string | undefined, r: Omit<Parameters<ReturnType<typeof agentWorkRecords>["record"]>[0], "modelId">): Promise<string> {
  if (modelId === undefined || modelId.trim() === "") return `Agent version not recorded: AGENT_MODEL is not set for the gate (ADR-0029).`;
  const w = await agentWorkRecords(o).record({ ...r, modelId: modelId.trim() });
  return w.ok
    ? `Recorded the ${r.role}'s work, agent version ${w.agentVersion.slice(0, 12)}${w.commit ? ` (records commit ${w.commit})` : ""}.`
    : `Agent version not recorded (${w.reason}): ${w.detail}`;
}

/** The jobs a product owner's proposal defines: those of each prd/*.md file in it (not the whole graph's). */
export function proposedJobIds(files: readonly { path: string; content: string }[]): string[] {
  return files.filter((f) => /^prd\/[^/]+\.md$/.test(f.path)).flatMap((f) => prdJobs(f.content).map((j) => j.id));
}
