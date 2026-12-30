// J-403 (PRD-004; ADR-0008; kit trace_completeness, E12): every agent call leaves a complete trace. The run ledger
// (J-124) feeds the tracer each model request and its answer, so the trace rides on the run record the agent job
// already hands the gate; the gate sets each trace's agent version itself (J-107) and records an incomplete trace as a
// finding, linked to the run and the intent (ADR-0008 point 3). Tests: tests/J-403.
import { SEARCHER_INSTRUCTIONS, SEARCHER_TOOL } from "../search/variant-search.ts";
import { LOOK_TOOL, OPERATOR_INSTRUCTIONS, REPORT_TOOL } from "../operator/operate.ts";
import { createHash, randomUUID } from "node:crypto";
import type { GraphStore, IntentTrace, RunRecord, TraceCall } from "../store/graph-store.ts";
import type { ModelRequest, ModelResponse } from "./run.ts";
import { agentVersion, roleVersion } from "./agent-version.ts";
import { DESIGN_REVIEWER_INSTRUCTIONS, DESIGN_TOOL } from "../reviewer/design-review.ts";
import { REPORTER_INSTRUCTIONS, REPORTER_TOOL } from "../reviewer/reporter.ts";

export type { IntentTrace, TraceCall } from "../store/graph-store.ts";

/** The most calls one run's traces keep; past it, the trace says so and is incomplete. */
export const MAX_TRACE_CALLS = 400;
const sha = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");
const imageSha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

/** J-404: one turn of a conversation as the trace hashes and stores it: the model's calls, and each answer's text. */
export interface TurnContent { calls: unknown[]; results: { id: string; text: string; error: boolean; images: string[] }[] }
/** J-404: what one model call was given beyond the prompt, and what it answered (or its error). */
export interface ModelCallContent { offered: string[]; choice: string | null; images: string[]; newTurns: TurnContent[]; reply?: string; error?: string }
/** J-404: an intent's content: its first prompt, and its model calls in order. */
export interface IntentContent { intentId: string; prompt: string; calls: ModelCallContent[] }
/** J-404: a run's content, handed to the gate as an artifact and stored in the product's records. */
export interface RunContent { runId: string; intents: IntentContent[] }

const turnsOf = (r: ModelRequest): TurnContent[] => (r.turns ?? []).map((t) => ({
  calls: JSON.parse(JSON.stringify(t.calls)) as unknown[],
  results: t.results.map((x) => ({ id: x.id, text: x.text, error: x.error ?? false, images: (x.images ?? []).map((i) => imageSha(i.bytes)) })),
}));

/** J-404: a model call's input hash, from its parts: the prompt, image hashes, tools offered, choice and turns so far. */
export function requestShaOf(prompt: string, images: readonly string[], tools: readonly string[], choice: string | null, turns: readonly TurnContent[]): string {
  return sha(JSON.stringify({ prompt, images, tools, choice, turns }));
}

/** What a model call was given, hashed: the prompt, the images, the tools offered, the choice and the turns so far. */
function requestSha(r: ModelRequest): string {
  return requestShaOf(r.prompt, (r.images ?? []).map((i) => imageSha(i.bytes)), (r.tools ?? []).map((t) => t.name), r.choice ?? null, turnsOf(r));
}

/** Per intent, in the order the calls came: the ledger calls request() before and answer() after each model call. */
export function tracer(o: { modelId?: string; now: () => Date }) {
  const traces = new Map<string, IntentTrace & { turnsSeen: number }>();
  // J-404: the content behind the hashes, per intent, and the model call waiting for its answer.
  const contents = new Map<string, IntentContent & { pending?: ModelCallContent }>();
  let total = 0;
  const of = (r: ModelRequest) => {
    let t = traces.get(r.intentId);
    if (!t) {
      t = { intentId: r.intentId, briefSha: sha(r.prompt), ...(o.modelId ? { modelId: o.modelId } : {}), calls: [], turnsSeen: 0 };
      traces.set(r.intentId, t);
    }
    return t;
  };
  const push = (t: IntentTrace, c: TraceCall) => { if (total < MAX_TRACE_CALLS) { t.calls.push(c); total++; } else t.truncated = true; };
  return {
    /** Before a model call: the tool calls the harness answered since the last one, from the request's turns. */
    request(r: ModelRequest) {
      const t = of(r);
      const turns = r.turns ?? [];
      for (const turn of turns.slice(t.turnsSeen)) {
        for (const call of turn.calls) {
          const answer = turn.results.find((x) => x.id === call.id);
          push(t, { tool: call.name, inputSha: sha(JSON.stringify(call.input)), ...(answer ? { outputSha: sha(answer.text) } : {}), costUsd: 0, finishedAt: o.now().toISOString() });
        }
      }
      const c = contents.get(r.intentId) ?? contents.set(r.intentId, { intentId: r.intentId, prompt: r.prompt, calls: [] }).get(r.intentId)!;
      c.pending = { offered: (r.tools ?? []).map((x) => x.name), choice: r.choice ?? null, images: (r.images ?? []).map((i) => imageSha(i.bytes)), newTurns: turnsOf(r).slice(t.turnsSeen) };
      t.turnsSeen = turns.length;
    },
    /** After a model call: its input and output hashes and its cost; a failed call's output is its error. */
    answer(r: ModelRequest, a: { response: ModelResponse } | { error: string; costUsd?: number }) {
      const t = of(r);
      const reply = "response" in a ? JSON.stringify({ output: a.response.output, calls: a.response.calls ?? [] }) : undefined;
      const out = reply !== undefined ? sha(reply) : sha((a as { error: string }).error);
      const c = contents.get(r.intentId);
      if (c?.pending) { c.calls.push({ ...c.pending, ...(reply !== undefined ? { reply } : { error: (a as { error: string }).error }) }); delete c.pending; }
      push(t, { tool: "model", inputSha: requestSha(r), outputSha: out, costUsd: "response" in a ? a.response.costUsd : a.costUsd ?? 0, finishedAt: o.now().toISOString() });
    },
    /** J-404: the content behind every traced call, to hand to the gate. */
    content(): IntentContent[] {
      return [...contents.values()].map(({ pending, ...c }) => { void pending; return JSON.parse(JSON.stringify(c)) as IntentContent; });
    },
    traces(): IntentTrace[] {
      return [...traces.values()].map(({ turnsSeen, ...t }) => { void turnsSeen; return { ...t, calls: t.calls.map((c) => ({ ...c })) }; });
    },
  };
}

/** The agent's version by code (J-107), from the role the run ID names and the model the trace records. */
export function traceAgentVersion(role: string, modelId: string): string {
  if (role === "tests") return roleVersion("test-writer", modelId);
  if (role === "implementation") return roleVersion("implementer", modelId);
  if (role === "design-reviewer") return agentVersion({ role, modelId, instructions: DESIGN_REVIEWER_INSTRUCTIONS, tool: DESIGN_TOOL });
  if (role === "reporter") return agentVersion({ role, modelId, instructions: REPORTER_INSTRUCTIONS, tool: REPORTER_TOOL });
  if (role === "searcher") return agentVersion({ role, modelId, instructions: SEARCHER_INSTRUCTIONS, tool: SEARCHER_TOOL });
  if (role === "operator") return agentVersion({ role, modelId, instructions: OPERATOR_INSTRUCTIONS, tool: [LOOK_TOOL, REPORT_TOOL] });
  return roleVersion(role as never, modelId);
}

/** Kit trace_completeness: the share of traces with a brief, an agent version, a call, and every call whole. */
export function traceCompleteness(traces: readonly IntentTrace[]): { rate: number; incomplete: { intentId: string; missing: string[] }[] } {
  const incomplete: { intentId: string; missing: string[] }[] = [];
  for (const t of traces) {
    const missing: string[] = [];
    if (!t.briefSha) missing.push("briefSha");
    if (!t.agentVersion) missing.push("agentVersion");
    if (t.truncated) missing.push("calls past the trace's limit");
    if (!Array.isArray(t.calls) || t.calls.length === 0) missing.push("calls");
    (t.calls ?? []).forEach((c, i) => {
      for (const f of ["inputSha", "outputSha", "finishedAt"] as const) if (!c[f]) missing.push(`calls[${i}] (${c.tool}) ${f}`);
      if (typeof c.costUsd !== "number") missing.push(`calls[${i}] (${c.tool}) costUsd`);
    });
    if (missing.length > 0) incomplete.push({ intentId: t.intentId, missing });
  }
  return { rate: traces.length === 0 ? 1 : (traces.length - incomplete.length) / traces.length, incomplete };
}

/** One open finding per incomplete trace of the run, linked to the run and the intent. Returns their IDs. */
export async function recordTraceFindings(store: GraphStore, run: RunRecord): Promise<string[]> {
  const ids: string[] = [];
  for (const i of traceCompleteness(run.traces ?? []).incomplete) {
    const id = randomUUID();
    await store.addNode({
      id, graph: "exploration", kind: "finding", status: "open", title: `incomplete trace: ${i.intentId}`.slice(0, 200),
      payload: { finding: "incomplete-trace", trace: { runId: run.runId, intentId: i.intentId }, missing: i.missing.slice(0, 50) },
    });
    ids.push(id);
  }
  return ids;
}
