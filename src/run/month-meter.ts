// J-194 (ADR-0051): a paid run's calls, held to what is left of its project's month. The most a call may cost is set aside in
// the table the console's chat uses too, in one conditional write, so runs and chat cannot pass the budget together. When the
// call ends, what it cost is counted in its place; a call whose cost is not known, or a run that dies, counts as the whole.
// The agents' own role can only call models (ADR-0012), so this uses a role of its own, for that one table. The table
// unreadable or refused: it throws, and no call is made. A call that does not
// fit only because of what jobs built beside it hold waits for them (J-252). Tests: tests/J-194, tests/J-252.
import { spawnSync } from "node:child_process";
import { CHAT_SPEND_TABLE, heldUsdOf, monthKey, reserveWrite, settleWrite, spentUsdOf } from "./chat-spend.ts";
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

function monthItem(o: { env: Record<string, string | undefined>; product: string; month: string; aws?: Aws }): unknown {
  const r = dynamodb(o)(["get-item", "--table-name", CHAT_SPEND_TABLE, "--key", JSON.stringify({ id: { S: monthKey(o.product, o.month) } }), "--consistent-read"]);
  if (r.status !== 0) throw new Error(`the month's spending could not be read: ${firstLine(r.stderr)}`);
  return r.stdout.trim() === "" ? undefined : (JSON.parse(r.stdout) as { Item?: unknown }).Item;
}

/** What the table holds of the project's month: by the chat and by the runs. */
export const tableSpentUsd = (o: { env: Record<string, string | undefined>; product: string; month: string; aws?: Aws }): number => spentUsdOf(monthItem(o));

const dollars = (n: number) => `$${n.toFixed(2)}`;

/** J-252: how long a call waits for the money that other jobs of its run hold, and how often it looks. */
export const HOLD_WAIT_MS = 10 * 60_000, HOLD_POLL_MS = 10_000;

/** limitUsd: the month's budget, less what the table does not hold (month-budget.ts). month: the one the run started in. */
export function monthMeter(o: { env: Record<string, string | undefined>; product: string; month: string; limitUsd: number; aws?: Aws; log?: (line: string) => void; wait?: (ms: number) => Promise<void> }): MonthMeter {
  const call = dynamodb(o), log = o.log ?? console.error;
  const wait = o.wait ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  // The jobs built at the same time are one workflow run.
  const id = o.env["GITHUB_RUN_ID"]?.trim(), run = id ? `${id}_${o.env["GITHUB_RUN_ATTEMPT"]?.trim() || "1"}` : undefined;
  const at = { table: CHAT_SPEND_TABLE, project: o.product, month: o.month, by: "run" as const, run };
  return {
    async reserve(mostUsd) {
      const write = reserveWrite({ ...at, usd: mostUsd, limitUsd: o.limitUsd });
      for (let waited = 0; ; waited += HOLD_POLL_MS) {
        const r = write === undefined ? undefined : call(["update-item", "--cli-input-json", JSON.stringify(write)]);
        if (r?.status === 0) break;
        if (r !== undefined && !r.stderr.includes("ConditionalCheckFailedException")) throw new Error(`the month's spending could not be written: ${firstLine(r.stderr)}`);
        const item = monthItem(o), left = Math.max(0, o.limitUsd - spentUsdOf(item)), held = run === undefined ? 0 : heldUsdOf(item, run);
        // Between the write and this look another call may have ended, so what is left now counts too.
        if (write !== undefined && run !== undefined && waited < HOLD_WAIT_MS && left + held >= mostUsd) {
          if (waited === 0) log(`The next call may cost up to ${dollars(mostUsd)}, and ${dollars(left)} is left: it waits for the ${dollars(held)} that jobs built beside it hold.`);
          await wait(HOLD_POLL_MS);
          continue;
        }
        throw new CapReached("budget", { needsUsd: mostUsd, why: `the next call may cost up to ${dollars(mostUsd)}, and ${dollars(left)} is left of ${o.product}'s budget for ${o.month}` });
      }
      return {
        async settle(usd) {
          const back = settleWrite({ ...at, heldUsd: mostUsd, spentUsd: usd });
          if (back === undefined) return;
          // Tried once: an add that went through and is sent again would give the money back twice. Left undone, more is counted, never less.
          const s = call(["update-item", "--cli-input-json", JSON.stringify(back)], { AWS_MAX_ATTEMPTS: "1" });
          if (s.status !== 0) log(`What a call did not spend stays counted, up to ${dollars(mostUsd)}: ${firstLine(s.stderr)}`);
        },
      };
    },
  };
}
