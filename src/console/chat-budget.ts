// J-181 (ADR-0048 point 5): the chat spends from its project's month. The most a message may cost is set aside before
// its first model call, in one conditional write, so two messages, or a message and a run, cannot pass the budget
// together. When the message ends, what it did not spend is given back. If front stops midway, the whole stays counted.
// Tests: tests/J-181.
import { monthBudget, type BudgetApproval } from "../run/month-budget.ts";
import type { RunRecord } from "../store/graph-store.ts";
import { MAX_MODEL_CALLS, MAX_OUTPUT_TOKENS } from "./chat.ts";
import { costUsd } from "./spend.ts";

export interface ChatLedger {
  /** What the chat has spent, or set aside, for a project in a month, in dollars. */
  spent(project: string, month: string): Promise<number>;
  /** Adds usd if the month's total then stays within limitUsd; false, adding nothing, if it does not. */
  reserve(project: string, month: string, usd: number, limitUsd: number): Promise<boolean>;
  /** Gives back what a message set aside and did not spend. */
  giveBack(project: string, month: string, usd: number): Promise<void>;
}

/** What the chat needs to know of its project's money, besides its own ledger. */
export interface ChatBudget {
  ledger: ChatLedger;
  budgets(): Promise<BudgetApproval[]>;
  runs(project: string): Promise<RunRecord[]>;
  /** The most the paid runs may cost that the records do not show yet. */
  unrecordedUsd(now: Date): Promise<number>;
}

/** Tokens a call adds around the text: the tools' own instructions, and each round's tool result. */
const AROUND_TOKENS = 2_000;

/**
 * The most each model call of one message may cost. No text has more tokens than bytes. Each call may write its whole
 * input to the cache, the dearest way to send it, and carries what the calls before it replied.
 */
export function mostPerCall(modelId: string, inputBytes: number): number[] {
  return Array.from({ length: MAX_MODEL_CALLS }, (_, i) =>
    costUsd(modelId, 0, MAX_OUTPUT_TOKENS, { readTokens: 0, writeTokens: inputBytes + AROUND_TOKENS + i * (MAX_OUTPUT_TOKENS + AROUND_TOKENS), ttl: "1h" }));
}

export interface Held { /** Called after each model call, with its cost, or undefined when it is not known. */ called(usd: number | undefined): void; settle(): Promise<void> }
export type Start = { ok: true; held: Held } | { ok: false; reason: "no_budget" | "budget_reached" | "budget_unreadable"; message: string; error?: unknown };

const dollars = (n: number) => `$${n.toFixed(2)}`;

export async function startMessage(b: ChatBudget, o: { project: string; modelId: string; inputBytes: number; now: Date }): Promise<Start> {
  const most = mostPerCall(o.modelId, o.inputBytes);
  const whole = most.reduce((a, n) => a + n, 0);
  let m: ReturnType<typeof monthBudget>;
  let unrecorded: number;
  let reserved: boolean;
  try {
    const [budgets, runs, hold] = await Promise.all([b.budgets(), b.runs(o.project), b.unrecordedUsd(o.now)]);
    m = monthBudget({ product: o.project, budgets, runs, now: o.now });
    unrecorded = hold;
    if (m.budget === undefined) return { ok: false, reason: "no_budget", message: `${o.project} has no budget for ${m.month}, so the chat cannot spend on it. Nothing was spent.` };
    reserved = await b.ledger.reserve(o.project, m.month, whole, m.left - unrecorded);
  } catch (error) {
    return { ok: false, reason: "budget_unreadable", message: "The project's budget could not be read, so nothing was spent. Try again in a few minutes.", error };
  }
  if (!reserved) {
    const chat = await b.ledger.spent(o.project, m.month).catch(() => undefined);
    return { ok: false, reason: "budget_reached", message: `This message may cost up to ${dollars(whole)}, and that does not fit what is left of ${o.project}'s ${dollars(m.budget)} budget for ${m.month}: ` +
      `its runs have spent ${dollars(m.spent)}${chat === undefined ? "" : ` and this chat ${dollars(chat)}`}${unrecorded > 0 ? `, and a run that is under way or has just ended may cost ${dollars(unrecorded)}` : ""}. Nothing was spent.` };
  }
  let spent = 0;
  let calls = 0;
  return { ok: true, held: {
    called(usd) { spent += usd ?? most[Math.min(calls, most.length - 1)]!; calls++; },
    async settle() { if (whole > spent) await b.ledger.giveBack(o.project, m.month, whole - spent); },
  } };
}
