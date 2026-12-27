// J-176, J-178, J-181, J-194 (ADR-0051): what a project may spend in a month, and whether a paid run may start. It reads no file, so the
// console can carry it. Tests: tests/J-176, tests/J-178.
import type { RunRecord } from "../store/graph-store.ts";

interface Approved { product: string; approvedBy: string; reason: string; on: string }
/** The budget of every month from `from` on, until a later one replaces it. */
export interface MonthlyBudget extends Approved { monthlyUsd: number; from: string }
/** An amount the owner added to one month. */
export interface ExtraBudget extends Approved { extraUsd: number; month: string }
export type BudgetApproval = MonthlyBudget | ExtraBudget;

export class BudgetReached extends Error {
  constructor(message: string) { super(message); this.name = "BudgetReached"; }
}

const PRODUCT = /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/;
const isDay = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) && new Date(s).toISOString().startsWith(s);
const isMonth = (v: unknown) => typeof v === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(v);
const isAmount = (v: unknown) => typeof v === "number" && Number.isFinite(v) && v > 0;
const filled = (v: unknown): v is string => typeof v === "string" && v.trim() !== "";
// Rounded, so cents a computer cannot hold exactly never refuse a run that fits.
const money = (n: number) => Math.round(n * 1e6) / 1e6;

export function parseBudgets(text: string): BudgetApproval[] {
  const list: unknown = JSON.parse(text);
  if (!Array.isArray(list)) throw new Error("the budgets file is not a list");
  return list.map((v): BudgetApproval => {
    const a = (v ?? {}) as Record<string, unknown>;
    const whole = "extraUsd" in a ? !("monthlyUsd" in a) && isAmount(a["extraUsd"]) && isMonth(a["month"]) : isAmount(a["monthlyUsd"]) && isMonth(a["from"]);
    const bad = !filled(a["product"]) || !PRODUCT.test(a["product"]) ? "its product is not owner/name"
      : !whole ? "it needs either monthlyUsd and from, or extraUsd and month: a positive amount and a YYYY-MM month"
      : !filled(a["approvedBy"]) || !filled(a["reason"]) ? "approvedBy or reason is missing"
      : !filled(a["on"]) || !isDay(a["on"]) ? "on is not a day" : undefined;
    if (bad) throw new Error(`the budget approval for ${String(a["product"])} is not whole: ${bad}`);
    return a as unknown as BudgetApproval;
  });
}

const monthOf = (d: Date) => d.toISOString().slice(0, 7);

/**
 * The project's month: its approved budget (undefined if none), what was spent of it, and what is left. tableUsd is what the
 * shared table holds, by the chat and the runs; a run from before J-194 is not in it, and counts by its record.
 */
export function monthBudget(o: { product: string; budgets: readonly BudgetApproval[]; runs: readonly RunRecord[]; tableUsd?: number; now: Date }): { month: string; budget: number | undefined; spent: number; left: number } {
  const month = monthOf(o.now);
  const own = o.budgets.filter((b) => b.product.toLowerCase() === o.product.toLowerCase());
  const inForce = own.filter((b): b is MonthlyBudget => "monthlyUsd" in b && b.from <= month)
    .reduce<MonthlyBudget | undefined>((a, b) => (a === undefined || b.from >= a.from ? b : a), undefined);
  const extras = own.filter((b): b is ExtraBudget => "extraUsd" in b && b.month === month);
  const cost = (r: RunRecord) => (r.usage.unpricedCalls ?? 0) > 0 ? Math.max(r.usage.costUsd, r.caps.costUsd ?? 0) : r.usage.costUsd;
  const budget = inForce === undefined && extras.length === 0 ? undefined : money(extras.reduce((n, b) => n + b.extraUsd, inForce?.monthlyUsd ?? 0));
  const spent = money(o.runs.filter((r) => r.counted !== true && monthOf(r.startedAt) === month).reduce((n, r) => n + cost(r), o.tableUsd ?? 0));
  return { month, budget, spent, left: money((budget ?? 0) - spent) };
}

/** Whether a paid run may start: while anything is left. Each of its calls is then held to what is left (monthMeter). */
export function startWithinBudget(o: { product: string; budgets: readonly BudgetApproval[]; runs: readonly RunRecord[]; tableUsd?: number; now: Date }): { month: string; budget: number; spent: number; left: number } {
  const { month, budget, spent, left } = monthBudget(o);
  if (budget === undefined) throw new BudgetReached(`${o.product} has no approved budget for ${month}, so no paid run starts (ADR-0051)`);
  if (left <= 0) {
    throw new BudgetReached(`${o.product} has spent $${spent.toFixed(2)} of its $${budget.toFixed(2)} budget for ${month}: no paid run starts until the owner approves more (ADR-0051)`);
  }
  return { month, budget, spent, left };
}
