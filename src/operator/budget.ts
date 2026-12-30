// J-242 (ADR-0056 point 4): the operator's own budget, which only the owner sets, in enterprise/operator-budget.json, in the form of
// enterprise/budgets.json and naming this factory. It is not a project's: no project pays for the operator, and the operator pays for
// nothing else. No file, or nothing left, and it does not start. Tests: tests/J-242.
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { monthBudget, parseBudgets } from "../run/month-budget.ts";
import { monthMeter, tableSpentUsd, type Aws, type MonthMeter } from "../run/month-meter.ts";

export const OPERATOR_BUDGET_PATH = "enterprise/operator-budget.json";

/** The operator's month, its spending held in the table every paid call is held in; or why it does not start. */
export function operatorMonth(o: { file: string; env: Record<string, string | undefined>; factory: string; now: Date; aws?: Aws }): { ok: true; month: MonthMeter; leftUsd: number } | { ok: false; why: string } {
  const month = o.now.toISOString().slice(0, 7), budgets = existsSync(o.file) ? parseBudgets(readFileSync(o.file, "utf8")) : [];
  const has = monthBudget({ product: o.factory, budgets, runs: [], now: o.now }).budget;
  if (has === undefined) return { ok: false, why: `the operator has no budget for ${month}` };
  const at = { env: o.env, product: o.factory, month, ...(o.aws === undefined ? {} : { aws: o.aws }) };
  const { left } = monthBudget({ product: o.factory, budgets, runs: [], tableUsd: tableSpentUsd(at), now: o.now });
  return left <= 0 ? { ok: false, why: `the operator's $${has.toFixed(2)} for ${month} is used up` } : { ok: true, month: monthMeter({ ...at, limitUsd: has }), leftUsd: left };
}

/** What requireBudget (src/run/budget-check.ts) is to a project's agents: the month its calls are held to, or the end of the job, with
 * nothing spent. That is no failure: the owner sees that work stopped, and not why. */
export async function requireBudget(o: { env: Record<string, string | undefined>; factory: string; now: Date }): Promise<MonthMeter> {
  const own = operatorMonth({ ...o, file: OPERATOR_BUDGET_PATH });
  if (own.ok) { console.log(`$${own.leftUsd.toFixed(2)} of the operator's budget is left this month.`); return own.month; }
  const line = `Not started: ${own.why}.`;
  console.log(line);
  if (o.env["GITHUB_STEP_SUMMARY"]) appendFileSync(o.env["GITHUB_STEP_SUMMARY"], `${line}\n\n`);
  process.exit(0);
}
