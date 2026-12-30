// J-259 (kit H2; ADR-0007 points 2 and 4): the tools each role that calls a model is given, by the role its run ID names. An
// agent's calls are answered by code that knows only these, so another tool does nothing. When the gate records the run, each
// call to another one is a finding: a sign that something the agent read asked for it, or that its instructions name a tool
// it does not have. Tests: tests/J-259.
import { randomUUID } from "node:crypto";
import { FILES_TOOL, READ_FILES_TOOL } from "../build-job/build-job.ts";
import { LOOK_TOOL, REPORT_TOOL } from "../operator/operate.ts";
import { ANSWER_TOOL, PLANNING_READ_TOOL } from "../planning/locked-tests.ts";
import { CITED_FINDINGS_TOOL, DESIGN_TOOL, VIEW_SCREENSHOTS_TOOL } from "../reviewer/design-review.ts";
import { REPORTER_TOOL } from "../reviewer/reporter.ts";
import { SEARCHER_TOOL } from "../search/variant-search.ts";
import type { GraphStore, RunRecord } from "../store/graph-store.ts";
import { runRole } from "../store/run-id.ts";
import { toolNotOffered } from "./run.ts";
import type { RunContent } from "./trace.ts";

const names = (...tools: { name: string }[]): readonly string[] => tools.map((t) => t.name);
export const ROLE_TOOLS: ReadonlyMap<string, readonly string[]> = new Map([
  ["tests", names(FILES_TOOL, READ_FILES_TOOL)],
  ["implementation", names(FILES_TOOL, READ_FILES_TOOL)],
  ["product-owner", names(PLANNING_READ_TOOL, ANSWER_TOOL)],
  ["reviewer", names(PLANNING_READ_TOOL, ANSWER_TOOL)],
  ["reviser", names(PLANNING_READ_TOOL, ANSWER_TOOL)],
  ["design-reviewer", names(VIEW_SCREENSHOTS_TOOL, CITED_FINDINGS_TOOL, DESIGN_TOOL)],
  ["reporter", names(REPORTER_TOOL)],
  ["searcher", names(SEARCHER_TOOL)],
  ["operator", names(LOOK_TOOL, REPORT_TOOL)],
]);

export const NOT_ITS_TOOL = "tool-not-given";
export interface OutsideCall { role: string; tool: string; intentId: string }

/**
 * Each tool a run asked for that its role does not have, once for each intent. The trace has the calls that were answered; the
 * content has those of the last reply too, which nothing answered. A role with no list has no tools.
 */
export function outsideCalls(run: Pick<RunRecord, "runId" | "traces">, content?: RunContent): OutsideCall[] {
  const role = runRole(run.runId) ?? "", its = ROLE_TOOLS.get(role) ?? [];
  const asked: [string, string][] = (run.traces ?? []).flatMap((t) => t.calls.filter((c) => c.tool !== "model").map((c): [string, string] => [t.intentId, c.tool]));
  for (const i of content?.intents ?? []) for (const c of i.calls) {
    // J-264: the model's own code ends the run at such a call, so there is an error in the place of the reply.
    const refused = c.error === undefined ? undefined : toolNotOffered(c.error);
    if (refused !== undefined) asked.push([i.intentId, refused]);
    let reply: { calls?: unknown } | undefined;
    try { reply = JSON.parse(c.reply ?? "{}") as { calls?: unknown }; } catch { continue; }
    if (Array.isArray(reply?.calls)) for (const x of reply.calls as { name?: unknown }[]) asked.push([i.intentId, String(x?.name)]);
  }
  const out = new Map<string, OutsideCall>();
  for (const [intentId, tool] of asked) if (!its.includes(tool)) out.set(JSON.stringify([intentId, tool]), { role, tool: tool.slice(0, 100), intentId });
  return [...out.values()];
}

/** One open finding for each, with the run. Returns their IDs. */
export async function recordOutsideCalls(store: GraphStore, run: RunRecord, content?: RunContent): Promise<string[]> {
  const ids: string[] = [];
  for (const c of outsideCalls(run, content)) {
    const id = randomUUID();
    await store.addNode({
      id, graph: "exploration", kind: "finding", status: "open", title: `the ${c.role} asked for a tool it does not have: ${c.tool}`.slice(0, 200),
      payload: { finding: NOT_ITS_TOOL, role: c.role, tool: c.tool, trace: { runId: run.runId, intentId: c.intentId } },
    });
    ids.push(id);
  }
  return ids;
}
