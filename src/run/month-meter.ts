// J-194 (ADR-0051): a paid run's calls, held to what is left of its project's month. The most a call may cost is set aside in
// the table the console's chat uses too, in one conditional write, so runs and chat cannot pass the budget together. When the
// call ends, what it cost is counted in its place; a call whose cost is not known, or a run that dies, counts as the whole.
// The agents' own role can only call models (ADR-0012), so this uses a role of its own, for that one table. The table
// unreadable or refused: it throws, and no call is made. Tests: tests/J-194.
import { spawnSync } from "node:child_process";
import { CHAT_SPEND_TABLE, monthKey, reserveWrite, settleWrite, spentUsdOf } from "./chat-spend.ts";
import { CapReached } from "./run.ts";

export interface MonthMeter {
  /** Sets the most a call may cost aside, or throws CapReached when it does not fit. */
  reserve(mostUsd: number): Promise<{ /** Counts what the call cost; undefined when that is not known. */ settle(usd: number | undefined): Promise<void> }>;
}

export type Aws = (args: string[], env: Record<string, string | undefined>) => { status: number | null; stdout: string; stderr: string };
const awsCli: Aws = (args, env) => spawnSync("aws", args, { encoding: "utf8", env: env as NodeJS.ProcessEnv, stdio: ["ignore", "pipe", "pipe"] });
const firstLine = (s: string) => (s || "the AWS CLI failed").trim().split("\n")[0]!;

function dynamodb(o: { env: Record<string, string | undefined>; aws?: Aws }) {
  const role = o.env["CHAT_SPEND_ROLE_ARN"]?.trim(), region = o.env["AWS_REGION"]?.trim();
  if (!role || !region) throw new Error("CHAT_SPEND_ROLE_ARN or AWS_REGION is not set, so the month's spending cannot be read");
  return (args: string[], env: Record<string, string> = {}) => (o.aws ?? awsCli)(["dynamodb", ...args, "--region", region, "--output", "json"], { ...o.env, AWS_ROLE_ARN: role, ...env });
}

/** What the table holds of the project's month: by the chat and by the runs. */
export function tableSpentUsd(o: { env: Record<string, string | undefined>; product: string; month: string; aws?: Aws }): number {
  const r = dynamodb(o)(["get-item", "--table-name", CHAT_SPEND_TABLE, "--key", JSON.stringify({ id: { S: monthKey(o.product, o.month) } }), "--consistent-read"]);
  if (r.status !== 0) throw new Error(`the month's spending could not be read: ${firstLine(r.stderr)}`);
  return spentUsdOf(r.stdout.trim() === "" ? undefined : (JSON.parse(r.stdout) as { Item?: unknown }).Item);
}

const dollars = (n: number) => `$${n.toFixed(2)}`;

/** limitUsd: the month's budget, less what the table does not hold (month-budget.ts). month: the one the run started in. */
export function monthMeter(o: { env: Record<string, string | undefined>; product: string; month: string; limitUsd: number; aws?: Aws; log?: (line: string) => void }): MonthMeter {
  const call = dynamodb(o);
  const at = { table: CHAT_SPEND_TABLE, project: o.product, month: o.month, by: "run" as const };
  return {
    async reserve(mostUsd) {
      const write = reserveWrite({ ...at, usd: mostUsd, limitUsd: o.limitUsd });
      const r = write === undefined ? undefined : call(["update-item", "--cli-input-json", JSON.stringify(write)]);
      if (r === undefined || (r.status !== 0 && r.stderr.includes("ConditionalCheckFailedException"))) {
        const left = Math.max(0, o.limitUsd - tableSpentUsd(o));
        throw new CapReached("budget", { needsUsd: mostUsd, why: `the next call may cost up to ${dollars(mostUsd)}, and ${dollars(left)} is left of ${o.product}'s budget for ${o.month}` });
      }
      if (r.status !== 0) throw new Error(`the month's spending could not be written: ${firstLine(r.stderr)}`);
      return {
        async settle(usd) {
          const back = usd === undefined ? undefined : settleWrite({ ...at, heldUsd: mostUsd, spentUsd: usd });
          if (back === undefined) return;
          // Tried once: an add that went through and is sent again would give the money back twice. Left undone, more is counted, never less.
          const s = call(["update-item", "--cli-input-json", JSON.stringify(back)], { AWS_MAX_ATTEMPTS: "1" });
          if (s.status !== 0) (o.log ?? console.error)(`What a call did not spend stays counted, up to ${dollars(mostUsd)}: ${firstLine(s.stderr)}`);
        },
      };
    },
  };
}
