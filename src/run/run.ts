// A run, within its caps (PRD-001, J-501; ADR-0012 rule 6; kit SPEC section 8, E7).
// The run dispatches intents from the frontier one at a time; independent work is other runs (ADR-0054). Every model call
// goes through a meter that checks the caps first: a call starts only if no cap is reached. At a cap the run stops,
// records which cap and the intent it was on, and changes nothing else; the frontier is computed from the graph, so
// the next run continues from it. Each intent is dispatched at most once per run, so work that makes no progress
// cannot loop.
import type { CheckType, GraphStore, RunCaps, RunRecord, RunUsage } from "../store/graph-store.ts";
import { provenJobIds } from "../proof/proven.ts";

export type { RunCaps } from "../store/graph-store.ts";

/** A tool a model may call: its input is checked against the schema (strictly, when strict). */
export interface ModelTool { name: string; description: string; schema: Record<string, unknown>; strict?: boolean }

/** One tool call of a model's reply (J-113, ADR-0031). */
export interface ToolCall { id: string; name: string; input: Record<string, unknown> }

/** One turn of a tool-use conversation: the model's calls, and the answer to each, by the call's id, in order. */
export interface ToolTurn {
  calls: readonly ToolCall[];
  /** images: shown with the answer's text, in order (J-121, ADR-0038: the screenshots a design reviewer asked for). */
  results: readonly { id: string; text: string; error?: true; images?: readonly { format: "png"; bytes: Uint8Array }[] }[];
}

export interface ModelRequest {
  intentId: string;
  prompt: string;
  /** Images shown after the prompt's text, in order (J-109, the design reviewer's screenshots). */
  images?: readonly { format: "png"; bytes: Uint8Array }[];
  /** The tools offered for this call (J-113). Without them, a model's own forced tool, if any, is used. */
  tools?: readonly ModelTool[];
  /** "any": the model must call one of the tools; a tool's name: it must call that one. */
  choice?: string;
  /** The turns so far, after the prompt. */
  turns?: readonly ToolTurn[];
}

export interface ModelResponse {
  output: string;
  /** The reply's tool calls, in order, when the request offered tools. */
  calls?: ToolCall[];
  /** Tokens the call used, as the provider reported them. */
  tokens: number;
  /** What the call cost, as the provider's usage prices it. */
  costUsd: number;
  /** Tokens read from the provider's prompt cache, when any were (ADR-0034). They are counted in tokens too. */
  cacheReadTokens?: number;
}

export interface Model {
  (request: ModelRequest): Promise<ModelResponse>;
  /** The most the call may cost, known before it is made (J-194, ADR-0051). */
  mostUsd?(request: ModelRequest): number;
}

/** A model call that failed; usage is what it cost when the provider reported it (kit E12: every call has a cost). */
export class ModelCallError extends Error {
  readonly usage?: { tokens: number; costUsd: number };
  constructor(message: string, usage?: { tokens: number; costUsd: number }) {
    super(message);
    this.name = "ModelCallError";
    if (usage !== undefined) this.usage = usage;
  }
}
/** J-264: the words of the error a reply leaves when it calls a tool that was not offered: the gate reads the tool's name from them. */
export const notOffered = (tool: string): string => `Bedrock's reply called ${JSON.stringify(tool.slice(0, 80))}, which was not offered`;
export const toolNotOffered = (error: string): string | undefined => {
  const quoted = /^Bedrock's reply called ("(?:[^"\\]|\\.)*"), which was not offered$/.exec(error)?.[1];
  return quoted === undefined ? undefined : JSON.parse(quoted) as string;
};
export type MeteredCall = (request: ModelRequest) => Promise<ModelResponse>;
export type Work = (intentId: string, call: MeteredCall, store: GraphStore) => Promise<void>;

export interface RunOptions {
  store: GraphStore;
  runId: string;
  caps: RunCaps;
  model: Model;
  work: Work;
  requiredChecks: readonly CheckType[];
  now?: () => Date;
}

export class CapReached extends Error {
  readonly cap: NonNullable<RunRecord["cap"]>;
  /** What stopped the run, for its log and summary. */
  readonly why: string;
  /** The most the call that did not fit the month could have cost. */
  readonly needsUsd?: number;
  constructor(cap: NonNullable<RunRecord["cap"]>, budget?: { why: string; needsUsd: number }) {
    super(`run cap reached: ${cap}`);
    this.cap = cap;
    this.why = budget?.why ?? `the run's ${cap} cap was reached`;
    if (budget !== undefined) this.needsUsd = budget.needsUsd;
  }
}

const VARIABLES = {
  calls: "FACTORY_CAP_CALLS",
  tokens: "FACTORY_CAP_TOKENS",
  minutes: "FACTORY_CAP_MINUTES",
} as const;

/** The run's caps from repository variables. All three must be set to positive numbers: no cap means no run. Dollars are the project's budget's (ADR-0051). */
export function capsFromEnv(env: Record<string, string | undefined>, now: Date): RunCaps {
  const read = (name: string): number => {
    const raw = env[name];
    const value = raw === undefined || raw.trim() === "" ? NaN : Number(raw);
    if (!Number.isFinite(value) || value <= 0) throw new Error(`${name} must be set to a positive number (ADR-0012 rule 6)`);
    return value;
  };
  return {
    calls: read(VARIABLES.calls),
    tokens: read(VARIABLES.tokens),
    deadline: new Date(now.getTime() + read(VARIABLES.minutes) * 60_000),
  };
}

/** Open intents spawned for jobs not yet proven, in the order they were created (kit `frontier`, by intent). */
export async function frontierIntents(store: GraphStore, requiredChecks: readonly CheckType[], now: Date): Promise<string[]> {
  const proven = new Set(await provenJobIds(store, requiredChecks, now));
  const out: string[] = [];
  for (const intent of await store.listNodes({ graph: "exploration", kind: "intent" })) {
    if (intent.status !== "open") continue;
    const jobs = (await store.listEdges({ kind: "spawns", src: intent.id })).map((e) => e.dst);
    if (jobs.some((j) => !proven.has(j))) out.push(intent.id);
  }
  return out;
}

export async function runLoop(o: RunOptions): Promise<RunRecord> {
  const now = o.now ?? (() => new Date());
  const startedAt = now();
  const usage: RunUsage = { calls: 0, tokens: 0, costUsd: 0 };
  let current: string | undefined;
  let stopped: NonNullable<RunRecord["cap"]> | undefined;

  const capReached = (): NonNullable<RunRecord["cap"]> | undefined => {
    if (usage.calls >= o.caps.calls) return "calls";
    if (usage.tokens >= o.caps.tokens) return "tokens";
    if (now().getTime() >= o.caps.deadline.getTime()) return "deadline";
    return undefined;
  };

  const call: MeteredCall = async (request) => {
    const cap = stopped ?? capReached();
    if (cap) {
      stopped = cap;
      throw new CapReached(cap);
    }
    usage.calls++;
    const response = await o.model(request);
    usage.tokens += response.tokens;
    usage.costUsd += response.costUsd;
    return response;
  };

  const finish = async (endedBy: RunRecord["endedBy"], extra: Partial<RunRecord> = {}): Promise<RunRecord> => {
    const record: RunRecord = {
      runId: o.runId, startedAt, endedAt: now(), endedBy, usage: { ...usage }, caps: o.caps,
      ...(current !== undefined ? { intentId: current } : {}), ...extra,
    };
    await o.store.recordRun(record);
    return record;
  };

  const dispatched = new Set<string>();
  for (;;) {
    const frontier = (await frontierIntents(o.store, o.requiredChecks, now())).filter((i) => !dispatched.has(i));
    if (frontier.length === 0) {
      current = undefined;
      return finish(dispatched.size > 0 && (await frontierIntents(o.store, o.requiredChecks, now())).length > 0 ? "no-progress" : "frontier-empty");
    }
    current = frontier[0]!;
    const cap = capReached();
    if (cap) return finish("cap", { cap });

    dispatched.add(current);
    try {
      await o.work(current, call, o.store);
    } catch (err) {
      if (!(err instanceof CapReached)) return finish("error", { error: (err as Error).message });
    }
    if (stopped) return finish("cap", { cap: stopped });
  }
}
