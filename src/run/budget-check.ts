// J-176 (ADR-0048): the check every paid agent makes before its model exists. Reads the project's recorded runs and the
// owner's approvals, and ends the job, having spent nothing, when the run does not fit the month. Tests: tests/J-176.
import { appendFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { githubApiCall, readRecords } from "../store/github-records.ts";
import { replayState } from "../store/records.ts";
import { BudgetReached, readBudgets, startWithinBudget } from "./budget.ts";
import { decodeRunRecord } from "./run-ledger.ts";

export const BUDGETS_FILE = fileURLToPath(new URL("../../enterprise/budgets.json", import.meta.url));

/** env: RECORDS_READ_TOKEN to read with, and EARLIER_RUNS, this workflow run's records not yet stored (base64, spaced). */
export async function requireBudget(o: { env: Record<string, string | undefined>; product: string | undefined; capUsd: number; now: Date }): Promise<void> {
  try {
    if (o.product === undefined) throw new BudgetReached("the outcome names no project, so no budget covers this run (ADR-0048)");
    const snap = await readRecords(githubApiCall(globalThis.fetch as any, o.product, o.env["RECORDS_READ_TOKEN"]));
    // Only the runs: the other records name jobs of the project's graph, which this check does not need.
    const store = await replayState(async (f) => (f === "runs.jsonl" ? snap.texts.get(f) : undefined));
    const earlier = (o.env["EARLIER_RUNS"] ?? "").split(/\s+/).filter((s) => s !== "").map(decodeRunRecord);
    const b = startWithinBudget({ product: o.product, budgets: readBudgets(BUDGETS_FILE), runs: await store.listRuns(), earlier, capUsd: o.capUsd, now: o.now });
    console.log(`Budget of ${o.product} for ${b.month}: $${b.spent.toFixed(2)} spent of $${b.budget.toFixed(2)}, $${b.left.toFixed(2)} left; this run may cost up to $${o.capUsd.toFixed(2)}.`);
  } catch (e) {
    if (!(e instanceof BudgetReached)) throw e;
    console.log(`Not started: ${e.message}.`);
    if (o.env["GITHUB_STEP_SUMMARY"]) appendFileSync(o.env["GITHUB_STEP_SUMMARY"], `### Not started: the budget\n\n${e.message}.\n`);
    process.exit(1);
  }
}
