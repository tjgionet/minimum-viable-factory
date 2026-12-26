// J-176 (ADR-0048): what a project may spend, and whether a paid run may start. Tests: tests/J-176.
import { existsSync, readFileSync } from "node:fs";
import type { RunRecord } from "../store/graph-store.ts";

/** One approval of the owner's; a project's budget is the sum of its approvals. */
export interface BudgetApproval { product: string; usd: number; approvedBy: string; reason: string; on: string }

export class BudgetReached extends Error {
  constructor(message: string) { super(message); this.name = "BudgetReached"; }
}

const PRODUCT = /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/;
const isDay = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) && new Date(s).toISOString().startsWith(s);
const filled = (v: unknown): v is string => typeof v === "string" && v.trim() !== "";
// Rounded, so cents a computer cannot hold exactly never refuse a run that fits.
const money = (n: number) => Math.round(n * 1e6) / 1e6;

export function readBudgets(file: string): BudgetApproval[] {
  if (!existsSync(file)) return [];
  const list: unknown = JSON.parse(readFileSync(file, "utf8"));
  if (!Array.isArray(list)) throw new Error("the budgets file is not a list");
  return list.map((v): BudgetApproval => {
    const a = (v ?? {}) as Record<string, unknown>;
    const bad = !filled(a["product"]) || !PRODUCT.test(a["product"]) ? "its product is not owner/name"
      : typeof a["usd"] !== "number" || !Number.isFinite(a["usd"]) || a["usd"] <= 0 ? "usd is not a positive number"
      : !filled(a["approvedBy"]) || !filled(a["reason"]) ? "approvedBy or reason is missing"
      : !filled(a["on"]) || !isDay(a["on"]) ? "on is not a day" : undefined;
    if (bad) throw new Error(`the budget approval for ${String(a["product"])} is not whole: ${bad}`);
    return { product: a["product"] as string, usd: a["usd"] as number, approvedBy: a["approvedBy"] as string, reason: a["reason"] as string, on: a["on"] as string };
  });
}

export function startWithinBudget(o: { product: string; budgets: readonly BudgetApproval[]; runs: readonly RunRecord[]; earlier?: readonly RunRecord[]; capUsd: number }): { budget: number; spent: number; left: number } {
  const own = o.budgets.filter((b) => b.product.toLowerCase() === o.product.toLowerCase());
  if (own.length === 0) throw new BudgetReached(`${o.product} has no approved budget, so no paid run starts (ADR-0048)`);
  const runs = new Map([...o.runs, ...(o.earlier ?? [])].map((r) => [r.runId, r]));
  const cost = (r: RunRecord) => (r.usage.unpricedCalls ?? 0) > 0 ? Math.max(r.usage.costUsd, r.caps.costUsd) : r.usage.costUsd;
  const budget = money(own.reduce((n, b) => n + b.usd, 0));
  const spent = money([...runs.values()].reduce((n, r) => n + cost(r), 0));
  const left = money(budget - spent);
  if (o.capUsd > left) {
    throw new BudgetReached(`${o.product} has spent $${spent.toFixed(2)} of its $${budget.toFixed(2)} budget, and this run may cost up to $${o.capUsd.toFixed(2)}: it does not start until the owner approves more (ADR-0048)`);
  }
  return { budget, spent, left };
}
