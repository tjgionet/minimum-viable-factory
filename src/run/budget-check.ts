// J-176, J-194 (ADR-0051): the check every paid agent makes before its model exists. Reads the owner's approvals and what the
// project's month has spent, and ends the job, having spent nothing, when nothing is left. What it returns holds each call
// to what is left. Tests: tests/J-176, tests/J-194.
import { appendFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { githubApiCall, readRecords } from "../store/github-records.ts";
import { replayState } from "../store/records.ts";
import { BudgetReached, readBudgets, startWithinBudget } from "./budget.ts";
import { monthMeter, tableSpentUsd, type MonthMeter } from "./month-meter.ts";

export const BUDGETS_FILE = fileURLToPath(new URL("../../enterprise/budgets.json", import.meta.url));

/** env: RECORDS_READ_TOKEN to read with. */
export async function requireBudget(o: { env: Record<string, string | undefined>; product: string | undefined; now: Date }): Promise<MonthMeter> {
  try {
    if (o.product === undefined) throw new BudgetReached("the outcome names no project, so no budget covers this run (ADR-0051)");
    const { env, product, now } = { ...o, product: o.product };
    const snap = await readRecords(githubApiCall(globalThis.fetch as any, product, env["RECORDS_READ_TOKEN"]));
    // Only the runs: the other records name jobs of the project's graph, which this check does not need.
    const store = await replayState(async (f) => (f === "runs.jsonl" ? snap.texts.get(f) : undefined));
    const tableUsd = tableSpentUsd({ env, product, month: now.toISOString().slice(0, 7) });
    const b = startWithinBudget({ product, budgets: readBudgets(BUDGETS_FILE), runs: await store.listRuns(), tableUsd, now });
    console.log(`Budget of ${product} for ${b.month}: $${b.spent.toFixed(2)} spent of $${b.budget.toFixed(2)}, $${b.left.toFixed(2)} left.`);
    return monthMeter({ env, product, month: b.month, limitUsd: b.left + tableUsd });
  } catch (e) {
    if (!(e instanceof BudgetReached)) throw e;
    console.log(`Not started: ${e.message}.`);
    if (o.env["GITHUB_STEP_SUMMARY"]) appendFileSync(o.env["GITHUB_STEP_SUMMARY"], `### Not started: the budget\n\n${e.message}.\n`);
    process.exit(1);
  }
}
