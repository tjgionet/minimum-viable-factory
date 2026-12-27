// J-176 (ADR-0048): the check every paid agent makes before its model exists. Reads the project's recorded runs and the
// owner's approvals, and ends the job, having spent nothing, when the run does not fit the month. Tests: tests/J-176.
import { spawnSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { githubApiCall, readRecords } from "../store/github-records.ts";
import { replayState } from "../store/records.ts";
import { BudgetReached, readBudgets, startWithinBudget } from "./budget.ts";
import { CHAT_SPEND_TABLE, chatUsdOf, monthKey } from "./chat-spend.ts";
import { decodeRunRecord } from "./run-ledger.ts";

export const BUDGETS_FILE = fileURLToPath(new URL("../../enterprise/budgets.json", import.meta.url));

type Aws = (args: string[], env: Record<string, string | undefined>) => { status: number | null; stdout: string; stderr: string };
const awsCli: Aws = (args, env) => spawnSync("aws", args, { encoding: "utf8", env: env as NodeJS.ProcessEnv, stdio: ["ignore", "pipe", "pipe"] });

/**
 * J-181 (ADR-0048 point 5): what the console's chat has spent of the project's month. The agents' role can only call
 * models (ADR-0012), so this reads with a role of its own, which can read that one table. Unreadable: it throws, and no
 * run starts.
 */
export function chatSpentUsd(o: { env: Record<string, string | undefined>; product: string; now: Date; aws?: Aws }): number {
  const role = o.env["CHAT_SPEND_ROLE_ARN"]?.trim(), region = o.env["AWS_REGION"]?.trim();
  if (!role || !region) throw new Error("CHAT_SPEND_ROLE_ARN or AWS_REGION is not set, so what the chat has spent cannot be read");
  const r = (o.aws ?? awsCli)(["dynamodb", "get-item", "--table-name", CHAT_SPEND_TABLE, "--key", JSON.stringify({ id: { S: monthKey(o.product, o.now.toISOString().slice(0, 7)) } }),
    "--consistent-read", "--region", region, "--output", "json"], { ...o.env, AWS_ROLE_ARN: role });
  if (r.status !== 0) throw new Error(`what the chat has spent could not be read: ${(r.stderr || "the AWS CLI failed").trim().split("\n")[0]}`);
  return chatUsdOf(r.stdout.trim() === "" ? undefined : (JSON.parse(r.stdout) as { Item?: unknown }).Item);
}

/** env: RECORDS_READ_TOKEN to read with, and EARLIER_RUNS, this workflow run's records not yet stored (base64, spaced). */
export async function requireBudget(o: { env: Record<string, string | undefined>; product: string | undefined; capUsd: number; now: Date }): Promise<void> {
  try {
    if (o.product === undefined) throw new BudgetReached("the outcome names no project, so no budget covers this run (ADR-0048)");
    const snap = await readRecords(githubApiCall(globalThis.fetch as any, o.product, o.env["RECORDS_READ_TOKEN"]));
    // Only the runs: the other records name jobs of the project's graph, which this check does not need.
    const store = await replayState(async (f) => (f === "runs.jsonl" ? snap.texts.get(f) : undefined));
    const earlier = (o.env["EARLIER_RUNS"] ?? "").split(/\s+/).filter((s) => s !== "").map(decodeRunRecord);
    const b = startWithinBudget({ product: o.product, budgets: readBudgets(BUDGETS_FILE), runs: await store.listRuns(), earlier, chatUsd: chatSpentUsd({ env: o.env, product: o.product, now: o.now }), capUsd: o.capUsd, now: o.now });
    console.log(`Budget of ${o.product} for ${b.month}: $${b.spent.toFixed(2)} spent of $${b.budget.toFixed(2)}, $${b.left.toFixed(2)} left; this run may cost up to $${o.capUsd.toFixed(2)}.`);
  } catch (e) {
    if (!(e instanceof BudgetReached)) throw e;
    console.log(`Not started: ${e.message}.`);
    if (o.env["GITHUB_STEP_SUMMARY"]) appendFileSync(o.env["GITHUB_STEP_SUMMARY"], `### Not started: the budget\n\n${e.message}.\n`);
    process.exit(1);
  }
}
