// J-124 (kit SPEC E7, E12, section 14 WO5; the kit's `runs` table): every agent workflow run leaves a run record in its
// product's records, whatever its end: done, refused, at a cap, or crashed. The ledger wraps the agent's model, counts
// every call (a failed call's reported usage too, or the call as unpriced, as the meter does), and writes the run
// record to the job's outputs after every call, so a run that crashes still hands its cost to the gate. The gate's
// ledger step records it (src/gate/run-record-cli.ts); src/measure/outcomes.ts computes cost per proven job from it.
import { ROUND, STEP_PATTERN } from "../store/run-id.ts";
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { CapReached, ModelCallError, type Model, type RunCaps } from "./run.ts";
import type { MonthMeter } from "./month-meter.ts";
import { outcomeRepository } from "../product-owner/product-owner.ts";
import type { IntentTrace, RunRecord, RunUsage, TraceCall } from "../store/graph-store.ts";
import { MAX_TRACE_CALLS, tracer } from "./trace.ts";

type EndedBy = RunRecord["endedBy"];
const ENDINGS: readonly EndedBy[] = ["frontier-empty", "cap", "no-progress", "error"];
const CAPS = ["calls", "tokens", "cost", "deadline", "budget"] as const;

export interface Ledger {
  /** The agent's model, counted. */
  model: Model;
  usage: RunUsage;
  /** J-226: what the run came to, before it ends: if its work was refused, its record says why. */
  cameTo(result: { ok: boolean; reason?: string; detail?: string }): void;
  /** The run's end: done ("frontier-empty"), refused ("no-progress"), at a cap, or an error. Writes the final record. */
  finish(endedBy: EndedBy, o?: { cap?: RunRecord["cap"]; intentId?: string; error?: string }): RunRecord;
}

const RUN_ID = new RegExp(`^https://github\\.com/[A-Za-z0-9-]+/[A-Za-z0-9._-]+/actions/runs/[0-9]+/attempts/[0-9]+#[a-z-]+${STEP_PATTERN}$`);

export function runLedger(o: { model: Model; runId: string; caps: RunCaps; now: () => Date; write: (record: string) => void; modelId?: string;
  /** J-404: the run's content (src/run/trace.ts RunContent, as JSON), after every call, for the trace artifact. */
  writeContent?: (content: string) => void;
  /** J-194 (ADR-0051): each call is held to what is left of the project's month before it is made. */
  month?: MonthMeter }): Ledger {
  const { month } = o;
  const mostUsd = o.model.mostUsd;
  if (month !== undefined && mostUsd === undefined) throw new Error("the model cannot say what a call may cost at most, so no budget can hold it");
  const startedAt = o.now();
  const usage: RunUsage = { calls: 0, tokens: 0, costUsd: 0 };
  // J-403 (ADR-0008): every call's trace rides on the run record.
  const trace = tracer({ ...(o.modelId ? { modelId: o.modelId } : {}), now: o.now });
  // The call that did not fit the month, once there was one: whatever the agent makes of it, the run ended at its budget.
  let refused: CapReached | undefined;
  const record = (endedBy: EndedBy, extra: { cap?: RunRecord["cap"]; intentId?: string; error?: string } = {}): RunRecord => ({
    runId: o.runId, startedAt, endedAt: o.now(), endedBy: refused ? "cap" : endedBy, usage: { ...usage }, caps: o.caps,
    ...(month !== undefined ? { counted: true as const } : {}),
    ...(refused ? { cap: "budget" as const, needsUsd: refused.needsUsd! } : extra.cap ? { cap: extra.cap } : {}), ...(extra.intentId ? { intentId: extra.intentId } : {}), ...(extra.error ? { error: extra.error.slice(0, 500) } : {}),
    ...(trace.traces().length > 0 ? { traces: trace.traces() } : {}),
  });
  // Until the run says how it ended, the latest record says it did not finish: a crash leaves exactly that.
  const interim = () => {
    o.write(encodeRunRecord(record("error", { error: "the run did not finish" })));
    o.writeContent?.(JSON.stringify({ runId: o.runId, intents: trace.content() }));
  };
  const model: Model = async (request) => {
    if (refused) throw refused;
    let held: Awaited<ReturnType<MonthMeter["reserve"]>> | undefined;
    try {
      held = await month?.reserve(mostUsd!(request));
    } catch (e) {
      if (e instanceof CapReached) refused = e;
      throw e;
    }
    let cost: number | undefined;
    usage.calls++;
    trace.request(request);
    try {
      const r = await model0(request);
      cost = r.costUsd;
      trace.answer(request, { response: r });
      usage.tokens += r.tokens;
      usage.costUsd = Math.round((usage.costUsd + r.costUsd) * 1e9) / 1e9;
      if (r.cacheReadTokens !== undefined) usage.cacheReadTokens = (usage.cacheReadTokens ?? 0) + r.cacheReadTokens;
      return r;
    } catch (e) {
      trace.answer(request, { error: (e as Error)?.message ?? String(e), ...(e instanceof ModelCallError && e.usage ? { costUsd: e.usage.costUsd } : {}) });
      if (e instanceof ModelCallError) {
        if (e.usage) {
          cost = e.usage.costUsd;
          usage.tokens += e.usage.tokens;
          usage.costUsd = Math.round((usage.costUsd + e.usage.costUsd) * 1e9) / 1e9;
        } else {
          usage.unpricedCalls = (usage.unpricedCalls ?? 0) + 1;
        }
      }
      throw e;
    } finally {
      await held?.settle(cost);
      interim();
    }
  };
  const model0 = o.model;
  let why: string | undefined;
  return {
    model, usage,
    cameTo(result) {
      why = result.ok ? undefined : `${result.reason ?? "refused"}: ${result.detail ?? ""}`.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, " ").trim();
    },
    finish(endedBy, extra = {}) {
      const r = record(endedBy, { ...(why === undefined || endedBy === "frontier-empty" ? {} : { error: why }), ...extra });
      // A run that made no model call has no cost to record, but one the budget stopped says what it needed.
      if (usage.calls > 0 || refused) o.write(encodeRunRecord(r));
      return r;
    },
  };
}

/** One base64 line: the run record as JSON, dates as ISO strings. */
export function encodeRunRecord(r: RunRecord): string {
  return Buffer.from(JSON.stringify({ ...r, startedAt: r.startedAt.toISOString(), endedAt: r.endedAt.toISOString(), caps: { ...r.caps, deadline: r.caps.deadline.toISOString() } }), "utf8").toString("base64");
}

/** The run record, or throws on anything that is not exactly one. */
export function decodeRunRecord(text: string): RunRecord {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(text)) throw new Error("the run record is not one base64 line");
  let v: any;
  try {
    v = JSON.parse(Buffer.from(text, "base64").toString("utf8"));
  } catch {
    throw new Error("the run record is not JSON");
  }
  const num = (x: unknown) => typeof x === "number" && Number.isFinite(x) && x >= 0;
  const date = (x: unknown) => typeof x === "string" && !Number.isNaN(Date.parse(x));
  if (typeof v !== "object" || v === null) throw new Error("the run record is not an object");
  const allowed = new Set(["runId", "startedAt", "endedAt", "endedBy", "cap", "intentId", "usage", "caps", "error", "traces", "needsUsd", "counted"]);
  if (Object.keys(v).some((k) => !allowed.has(k))) throw new Error("the run record has fields it may not have");
  if (typeof v.runId !== "string" || !RUN_ID.test(v.runId)) throw new Error("the run record's runId is not a workflow run");
  if (!date(v.startedAt) || !date(v.endedAt)) throw new Error("the run record's times are not dates");
  if (!ENDINGS.includes(v.endedBy)) throw new Error("the run record's end is not one the kit names");
  if (v.cap !== undefined && !(CAPS as readonly string[]).includes(v.cap)) throw new Error("the run record's cap is not a cap");
  if ((v.cap === "budget") !== (v.needsUsd !== undefined) || (v.needsUsd !== undefined && !num(v.needsUsd))) throw new Error("the run record's budget stop is malformed");
  if (v.counted !== undefined && v.counted !== true) throw new Error("the run record's counted is malformed");
  if (v.intentId !== undefined && (typeof v.intentId !== "string" || v.intentId.length > 300)) throw new Error("the run record's intent is malformed");
  if (v.error !== undefined && (typeof v.error !== "string" || v.error.length > 500)) throw new Error("the run record's error is malformed");
  const u = v.usage;
  if (typeof u !== "object" || u === null || !num(u.calls) || !num(u.tokens) || !num(u.costUsd)
    || (u.cacheReadTokens !== undefined && !num(u.cacheReadTokens)) || (u.unpricedCalls !== undefined && !num(u.unpricedCalls))) throw new Error("the run record's usage is malformed");
  const c = v.caps;
  if (typeof c !== "object" || c === null || !num(c.calls) || !num(c.tokens) || (c.costUsd !== undefined && !num(c.costUsd)) || !date(c.deadline)) throw new Error("the run record's caps are malformed");
  const traces = v.traces === undefined ? undefined : decodeTraces(v.traces);
  return {
    runId: v.runId, startedAt: new Date(v.startedAt), endedAt: new Date(v.endedAt), endedBy: v.endedBy,
    usage: { calls: u.calls, tokens: u.tokens, costUsd: u.costUsd, ...(u.cacheReadTokens !== undefined ? { cacheReadTokens: u.cacheReadTokens } : {}), ...(u.unpricedCalls !== undefined ? { unpricedCalls: u.unpricedCalls } : {}) },
    caps: { calls: c.calls, tokens: c.tokens, ...(c.costUsd !== undefined ? { costUsd: c.costUsd } : {}), deadline: new Date(c.deadline) },
    ...(v.cap ? { cap: v.cap } : {}), ...(v.needsUsd !== undefined ? { needsUsd: v.needsUsd } : {}), ...(v.counted ? { counted: true as const } : {}), ...(v.intentId ? { intentId: v.intentId } : {}), ...(v.error ? { error: v.error } : {}),
    ...(traces ? { traces } : {}),
  };
}

const HEX64 = /^[0-9a-f]{64}$/;
/** J-403: a run record's traces, read strictly; a field may be missing (completeness says so), never malformed. */
function decodeTraces(x: unknown): IntentTrace[] {
  if (!Array.isArray(x) || x.length > 200) throw new Error("the run record's traces are not a list");
  let calls = 0;
  return x.map((t: any) => {
    if (typeof t !== "object" || t === null) throw new Error("a trace is not an object");
    if (Object.keys(t).some((k) => !["intentId", "briefSha", "modelId", "agentVersion", "calls", "truncated"].includes(k))) throw new Error("a trace has fields it may not have");
    if (typeof t.intentId !== "string" || t.intentId.length === 0 || t.intentId.length > 300) throw new Error("a trace's intent is malformed");
    if (t.briefSha !== undefined && !HEX64.test(t.briefSha)) throw new Error("a trace's brief hash is malformed");
    if (t.agentVersion !== undefined && !HEX64.test(t.agentVersion)) throw new Error("a trace's agent version is malformed");
    if (t.modelId !== undefined && (typeof t.modelId !== "string" || t.modelId.length > 200)) throw new Error("a trace's model is malformed");
    if (t.truncated !== undefined && t.truncated !== true) throw new Error("a trace's truncation is malformed");
    if (!Array.isArray(t.calls)) throw new Error("a trace's calls are not a list");
    calls += t.calls.length;
    if (calls > MAX_TRACE_CALLS) throw new Error("the run record's traces have too many calls");
    const out: TraceCall[] = t.calls.map((c: any) => {
      if (typeof c !== "object" || c === null || Object.keys(c).some((k) => !["tool", "inputSha", "outputSha", "costUsd", "finishedAt"].includes(k))) throw new Error("a trace call has fields it may not have");
      if (typeof c.tool !== "string" || !/^[a-z][a-z0-9_-]{0,63}$/.test(c.tool)) throw new Error("a trace call's tool is malformed");
      for (const f of ["inputSha", "outputSha"]) if (c[f] !== undefined && !HEX64.test(c[f])) throw new Error(`a trace call's ${f} is malformed`);
      if (c.costUsd !== undefined && !(typeof c.costUsd === "number" && Number.isFinite(c.costUsd) && c.costUsd >= 0)) throw new Error("a trace call's cost is malformed");
      if (c.finishedAt !== undefined && (typeof c.finishedAt !== "string" || Number.isNaN(Date.parse(c.finishedAt)))) throw new Error("a trace call's time is malformed");
      return { tool: c.tool, ...(c.inputSha ? { inputSha: c.inputSha } : {}), ...(c.outputSha ? { outputSha: c.outputSha } : {}), ...(c.costUsd !== undefined ? { costUsd: c.costUsd } : {}), ...(c.finishedAt ? { finishedAt: c.finishedAt } : {}) };
    });
    return { intentId: t.intentId, ...(t.briefSha ? { briefSha: t.briefSha } : {}), ...(t.modelId ? { modelId: t.modelId } : {}), ...(t.agentVersion ? { agentVersion: t.agentVersion } : {}), calls: out, ...(t.truncated ? { truncated: true as const } : {}) };
  });
}

/** The run's ID: its workflow run, attempt and the agent job's role, as a link, and which step of the factory's run it is (ROUND). */
export function workflowRunId(env: Record<string, string | undefined>, role: string): string {
  const repo = env["GITHUB_REPOSITORY"] ?? "", round = env["ROUND"] ?? "";
  if (!ROUND.test(round)) throw new Error("ROUND is not a step of the factory's run");
  return `https://github.com/${repo}/actions/runs/${env["GITHUB_RUN_ID"] ?? "0"}/attempts/${env["GITHUB_RUN_ATTEMPT"] ?? "1"}#${role}${round}`;
}

/**
 * The ledger as an agent CLI uses it in a GitHub workflow: the run record goes to the job's output `run`, and the
 * product to `run_repository`, for the gate's ledger step. Outside a workflow nothing is written.
 */
export function githubLedger(o: { env: Record<string, string | undefined>; role: string; model: Model; caps: RunCaps; now: () => Date; repository?: string; modelId?: string; month: MonthMeter }): Ledger {
  const out = o.env["GITHUB_OUTPUT"];
  if (out && o.repository) appendFileSync(out, `run_repository=${o.repository}\n`);
  // J-404 (ADR-0008 point 2): the content behind the trace's hashes goes to a file the job uploads as its trace artifact.
  const temp = o.env["RUNNER_TEMP"];
  const writeContent = out && temp ? (c: string) => { mkdirSync(`${temp}/trace-content`, { recursive: true }); writeFileSync(`${temp}/trace-content/trace.json`, c); } : undefined;
  return runLedger({ model: o.model, month: o.month, runId: workflowRunId(o.env, o.role), caps: o.caps, now: o.now, write: (rec) => { if (out) appendFileSync(out, `run=${rec}\n`); }, ...(o.modelId ? { modelId: o.modelId } : {}), ...(writeContent ? { writeContent } : {}) });
}

/** The product an outcome names, read from this repository's outcomes/; undefined if it cannot be read. */
export function outcomeProduct(outcomeFile: string): string | undefined {
  if (!/^outcomes\/[a-z0-9][a-z0-9-]{0,99}\.md$/.test(outcomeFile)) return undefined;
  try {
    return outcomeRepository(readFileSync(new URL(`../../${outcomeFile}`, import.meta.url), "utf8"));
  } catch {
    return undefined;
  }
}

/** How a run ended, from its result: done, at a cap, or refused. */
export function endedBy(result: { ok: boolean; reason?: string }): RunRecord["endedBy"] {
  return result.ok ? "frontier-empty" : result.reason === "cap_reached" ? "cap" : "no-progress";
}
