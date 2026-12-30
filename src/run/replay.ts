// J-404 (PRD-001; ADR-0008): a run can be replayed from its records. For any intent, the content the gate stored
// (src/run/trace.ts RunContent, from the agent job's trace artifact) is rebuilt into the calls the trace records, and each
// is compared by hash, in order: what the agent was given (its brief and every model request), and what it did (every
// model reply and every tool call the harness answered). Model replies cannot be regenerated: a replay confirms that the
// stored reply is the one the trace recorded. Tests: tests/J-404.
import { STEP_PATTERN } from "../store/run-id.ts";
import { createHash } from "node:crypto";
import type { IntentTrace, RunRecord } from "../store/graph-store.ts";
import { decodeRunRecord } from "./run-ledger.ts";
import { requestShaOf, type IntentContent, type RunContent, type TurnContent } from "./trace.ts";

const sha = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");

export type CallStatus = "match" | "mismatch" | "missing" | "extra";
export interface IntentReplay { intentId: string; brief: "match" | "mismatch" | "missing"; calls: { index: number; tool: string; status: CallStatus }[]; matched: boolean }

/** The calls the content rebuilds, in the trace's order: the harness's tool calls since the last model call, then it. */
function rebuild(content: IntentContent): { tool: string; inputSha: string; outputSha?: string }[] {
  const out: { tool: string; inputSha: string; outputSha?: string }[] = [];
  const turns: TurnContent[] = [];
  for (const m of content.calls) {
    for (const turn of m.newTurns) {
      for (const call of turn.calls as { id?: unknown; name?: unknown; input?: unknown }[]) {
        const answer = turn.results.find((r) => r.id === call.id);
        out.push({ tool: String(call.name), inputSha: sha(JSON.stringify(call.input)), ...(answer ? { outputSha: sha(answer.text) } : {}) });
      }
      turns.push(turn);
    }
    out.push({
      tool: "model", inputSha: requestShaOf(content.prompt, m.images, m.offered, m.choice, turns),
      ...(m.reply !== undefined ? { outputSha: sha(m.reply) } : m.error !== undefined ? { outputSha: sha(m.error) } : {}),
    });
  }
  return out;
}

/** One intent's replay: its brief and every call, rebuilt from the content and compared with the trace by hash. */
export function replayIntent(trace: IntentTrace, content: IntentContent | undefined): IntentReplay {
  if (content === undefined) {
    return { intentId: trace.intentId, brief: "missing", calls: trace.calls.map((c, index) => ({ index, tool: c.tool, status: "missing" as const })), matched: false };
  }
  const brief = trace.briefSha === undefined ? "missing" : trace.briefSha === sha(content.prompt) ? "match" : "mismatch";
  const rebuilt = rebuild(content);
  const calls: IntentReplay["calls"] = [];
  for (let i = 0; i < Math.max(rebuilt.length, trace.calls.length); i++) {
    const t = trace.calls[i], r = rebuilt[i];
    if (t === undefined) { calls.push({ index: i, tool: r!.tool, status: "extra" }); continue; }
    if (r === undefined) { calls.push({ index: i, tool: t.tool, status: "missing" }); continue; }
    const same = t.tool === r.tool && t.inputSha === r.inputSha && t.outputSha === r.outputSha;
    calls.push({ index: i, tool: t.tool, status: same ? "match" : "mismatch" });
  }
  return { intentId: trace.intentId, brief, calls, matched: brief === "match" && calls.length > 0 && calls.every((c) => c.status === "match") };
}

/** Every intent of a run. */
export function replayRun(run: RunRecord, content: RunContent | undefined): IntentReplay[] {
  return (run.traces ?? []).map((t) => replayIntent(t, content?.intents.find((i) => i.intentId === t.intentId)));
}

/** The records file a run's content is stored in, under state/traces/: its workflow run, attempt and role. */
export function traceFileName(runId: string): string {
  const m = new RegExp(`/actions/runs/([0-9]+)/attempts/([0-9]+)#([a-z-]+${STEP_PATTERN})$`).exec(runId);
  if (!m) throw new Error(`not a run ID: ${runId}`);
  return `${m[1]}-${m[2]}-${m[3]}.json`;
}

/** The most bytes of one run's content: an implementer's reply alone may be 768 KiB (src/build-job/build-job.ts). */
export const MAX_CONTENT_BYTES = 8 * 1024 * 1024;

/** A run's content, read strictly: it comes from an agent job's artifact. */
export function decodeRunContent(text: string): RunContent {
  if (text.length > MAX_CONTENT_BYTES) throw new Error("the trace's content is too large");
  const v = JSON.parse(text) as unknown;
  const bad = (why: string) => new Error(`the trace's content ${why}`);
  if (typeof v !== "object" || v === null) throw bad("is not an object");
  const o = v as { runId?: unknown; intents?: unknown };
  if (typeof o.runId !== "string" || !Array.isArray(o.intents)) throw bad("has no runId or intents");
  for (const i of o.intents as Record<string, unknown>[]) {
    if (typeof i !== "object" || i === null || typeof i["intentId"] !== "string" || typeof i["prompt"] !== "string" || !Array.isArray(i["calls"])) throw bad("has a malformed intent");
    for (const c of i["calls"] as Record<string, unknown>[]) {
      if (typeof c !== "object" || c === null || !Array.isArray(c["offered"]) || !Array.isArray(c["images"]) || !Array.isArray(c["newTurns"])) throw bad("has a malformed call");
      if (c["reply"] !== undefined && typeof c["reply"] !== "string") throw bad("has a malformed reply");
      if (c["error"] !== undefined && typeof c["error"] !== "string") throw bad("has a malformed error");
      for (const t of c["newTurns"] as Record<string, unknown>[]) {
        if (typeof t !== "object" || t === null || !Array.isArray(t["calls"]) || !Array.isArray(t["results"])) throw bad("has a malformed turn");
        for (const r of t["results"] as Record<string, unknown>[]) if (typeof r?.["id"] !== "string" || typeof r["text"] !== "string") throw bad("has a malformed answer");
      }
    }
  }
  return o as RunContent;
}

/**
 * A run's replay from the product's records alone (paths under state/): its run record from runs.jsonl, and its content
 * from traces/<file>. `recorded` is false when no content was stored for it (a run from before J-404, or one whose
 * artifact did not reach the gate).
 */
export async function replayFromState(read: (path: string) => Promise<string | undefined>, runId: string):
  Promise<{ found: boolean; recorded: boolean; intents: IntentReplay[] }> {
  let run: RunRecord | undefined;
  for (const line of ((await read("runs.jsonl")) ?? "").split("\n")) {
    if (line.trim() === "") continue;
    const op = JSON.parse(line) as { op?: string; run?: { runId?: string } };
    if (op.op === "run" && op.run?.runId === runId) run = decodeRunRecord(Buffer.from(JSON.stringify(op.run), "utf8").toString("base64"));
  }
  if (run === undefined) return { found: false, recorded: false, intents: [] };
  const text = await read(`traces/${traceFileName(runId)}`);
  const content = text === undefined ? undefined : decodeRunContent(text);
  return { found: true, recorded: content !== undefined, intents: replayRun(run, content) };
}
