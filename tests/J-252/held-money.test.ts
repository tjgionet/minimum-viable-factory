// J-252 (ADR-0051, ADR-0054): jobs built together do not stop one another for money. Found with Pong's J-21 near the end of its budget:
// each job sets aside the most its next call may cost, so together they held more than they would spend, and calls that would have
// fitted one after another were refused.
//   src/coordinator/next-step.ts  jobsToBuild(state, { leftUsd, firstCallUsd }): no more jobs than the money can hold a first call for
//   src/build-job/build-job.ts    firstCallUsd(modelId): about the most a builder's first call may cost
//   src/run/month-meter.ts        monthMeter({ …, wait }): with GITHUB_RUN_ID, what a run's calls hold is kept beside the month's total,
//     and a call that does not fit waits for what the others hold: HOLD_POLL_MS at a time, for at most HOLD_WAIT_MS
// No network. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { BUILD_OUTPUT_TOKENS, firstCallUsd } from "../../src/build-job/build-job.ts";
import { parseProductJobs, productStore } from "../../src/build-job/product-jobs.ts";
import { checkWorkflowText } from "../../src/consistency/workflows.ts";
import { costUsd } from "../../src/console/spend.ts";
import { jobsToBuild } from "../../src/coordinator/next-step.ts";
import { HOLD_POLL_MS, HOLD_WAIT_MS, monthMeter, tableSpentUsd } from "../../src/run/month-meter.ts";
import { CapReached } from "../../src/run/run.ts";

const GAME = "acme/game", MONTH = "2026-12", NOW = new Date("2026-12-30T12:00:00Z");
const ENV = { CHAT_SPEND_ROLE_ARN: "arn:aws:iam::123456789012:role/month", AWS_REGION: "us-east-1", GITHUB_RUN_ID: "7", GITHUB_RUN_ATTEMPT: "1" };

/** The table as DynamoDB keeps it: one conditional update at a time, each name in the expression with its own value. */
function table() {
  const item: Record<string, number> = {};
  const state = { most: 0, writes: 0, refuse: false };
  const aws = (args: string[]) => {
    if (args[1] === "get-item") return { status: 0, stdout: Object.keys(item).length === 0 ? "" : JSON.stringify({ Item: Object.fromEntries(Object.entries(item).map(([k, n]) => [k, { N: String(n) }])) }), stderr: "" };
    if (state.refuse) return { status: 254, stdout: "", stderr: "AccessDenied: no" };
    const i = JSON.parse(args[args.indexOf("--cli-input-json") + 1]!), v = i.ExpressionAttributeValues;
    if (i.ConditionExpression !== undefined && item["micros"] !== undefined && item["micros"] > Number(v[":room"].N)) return { status: 254, stdout: "", stderr: "An error occurred (ConditionalCheckFailedException)" };
    for (const part of String(i.UpdateExpression).replace(/^ADD /, "").split(", ")) {
      const [name, value] = part.split(" ") as [string, string], field = i.ExpressionAttributeNames[name];
      item[field] = (item[field] ?? 0) + Number(v[value].N);
    }
    state.writes++; state.most = Math.max(state.most, item["micros"]!);
    return { status: 0, stdout: "", stderr: "" };
  };
  const waits: number[] = [];
  const meter = (limitUsd: number, o: { env?: Record<string, string>; during?: (n: number) => Promise<void> | void } = {}) => monthMeter({ env: { ...ENV, ...o.env }, product: GAME, month: MONTH, limitUsd, aws, log: () => {}, wait: async (ms) => { waits.push(ms); await o.during?.(waits.length); } });
  return { item, state, waits, meter, spent: () => tableSpentUsd({ env: ENV, product: GAME, month: MONTH, aws }) };
}
const stops = (p: Promise<unknown>) => assert.rejects(p, (e: any) => e instanceof CapReached && e.cap === "budget" && e.needsUsd === 1);

test("[J-252#1] with money for one call one job starts, and not three; never none", async () => {
  const ids = ["J-1", "J-2", "J-3", "J-4"], prd = "prd/PRD-001-play.md";
  const files: Record<string, string> = {
    "graph.md": `# Graph\n\n## Outcomes\n\n| ID | Outcome | Factory outcome |\n|---|---|---|\n| [PRD-001](${prd}) | Play | outcomes/play.md |\n\n## Jobs\n\n| Job | Title | Requires | Anchors | Status |\n|---|---|---|---|---|\n${ids.map((j) => `| ${j} | Do ${j} | | \`src/\` | open |\n`).join("")}`,
    [prd]: `# PRD-001: Play\n\n## Done when\n- It plays\n\n## Jobs\n\n${ids.map((j) => `### ${j} Do ${j}\nRequires: none. Anchors: \`src/\`.\n\n- ${j} is done\n`).join("\n")}`,
  };
  const store = await productStore(parseProductJobs(files["graph.md"]!, (p) => files[p]));
  const jobs = async (leftUsd: number) => (await jobsToBuild({ store, now: NOW, tested: async () => false }, { leftUsd, firstCallUsd: 0.5 })).length;
  assert.deepEqual([await jobs(0.7), await jobs(1.2), await jobs(1.5), await jobs(20), await jobs(0.1)], [1, 2, 3, 3, 1]);
});

test("[J-252#2] a first call is priced by the model, with a whole brief and all it may write", () => {
  const model = "us.anthropic.claude-sonnet-5-6", usd = firstCallUsd(model);
  assert.ok(usd > costUsd(model, 60_000, BUILD_OUTPUT_TOKENS) && usd < 1, String(usd));
  const cli = readFileSync(new URL("../../src/coordinator/next-step-cli.ts", import.meta.url), "utf8");
  assert.match(cli, /jobsToBuild\(state, \{ leftUsd: left, firstCallUsd: firstCallUsd\(need\("FACTORY_MODEL_ID"\)\) \}\)/);
  assert.match(readFileSync(new URL("../../src/build-job/build-cli.ts", import.meta.url), "utf8"), /maxTokens: BUILD_OUTPUT_TOKENS/);
  const wf = readFileSync(new URL("../../.github/workflows/factory-next.yml", import.meta.url), "utf8");
  assert.deepEqual(checkWorkflowText("factory-next.yml", wf), []);
  assert.match(wf, /\n      FACTORY_MODEL_ID: \$\{\{ vars\.FACTORY_MODEL_ID \}\}\n/);
});

test("[J-252#3] a call that does not fit waits while another job of its run holds money, and goes on when some is given back", async () => {
  const t = table(), beside = await t.meter(1.5).reserve(1);
  const mine = await t.meter(1.5, { during: async (n) => { if (n === 3) await beside.settle(0.2); } }).reserve(1);
  assert.deepEqual(t.waits, [HOLD_POLL_MS, HOLD_POLL_MS, HOLD_POLL_MS]);
  await mine.settle(0.3);
  assert.equal(t.spent(), 0.5);
  assert.equal(t.item["held_7_1"], 0, "nothing is held once no call is under way");
});

test("[J-252#4] money that was counted, not given back, is waited for no more", async () => {
  const t = table(), beside = await t.meter(1.5).reserve(1);
  await stops(t.meter(1.5, { during: () => beside.settle(1) }).reserve(1));
  assert.equal(t.waits.length, 1);
  const u = table(), unknown = await u.meter(1.5).reserve(1);
  await stops(u.meter(1.5, { during: () => unknown.settle(undefined) }).reserve(1));
  assert.equal(u.waits.length, 1, "a call whose cost is not known is counted whole, and holds nothing");
  assert.equal(u.spent(), 1);
});

test("[J-252#5] it stops at once with nothing held by its run, or when all that is held would not be enough", async () => {
  const t = table();
  await (await t.meter(1.5).reserve(1)).settle(1);
  await stops(t.meter(1.5).reserve(1));
  const other = table();
  await other.meter(1.5, { env: { GITHUB_RUN_ID: "8" } }).reserve(1);
  await stops(other.meter(1.5).reserve(1));
  const again = table();
  await again.meter(1.5, { env: { GITHUB_RUN_ATTEMPT: "2" } }).reserve(1);
  await stops(again.meter(1.5).reserve(1));
  const small = table();
  await (await small.meter(1.5).reserve(1)).settle(1);
  await small.meter(1.5).reserve(0.4);
  await stops(small.meter(1.5).reserve(1));
  await stops(table().meter(0.5).reserve(1));
  assert.deepEqual([t, other, again, small].map((x) => x.waits.length), [0, 0, 0, 0]);
});

test("[J-252#6] it waits for at most ten minutes", async () => {
  const t = table();
  await t.meter(1.5).reserve(1);
  await stops(t.meter(1.5).reserve(1));
  assert.equal(t.waits.reduce((a, b) => a + b, 0), HOLD_WAIT_MS);
  assert.equal(HOLD_WAIT_MS, 600_000);
  t.state.refuse = true;
  await assert.rejects(t.meter(1.5).reserve(1), /could not be written/);
});

test("[J-252#7] no order of calls spends more than the budget", async () => {
  let seed = 7;
  const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  let waited = 0, stopped = 0;
  for (let round = 0; round < 200; round++) {
    const t = table(), limit = 1 + 3 * random(), beat = () => new Promise<void>((r) => setImmediate(r));
    await Promise.all([1, 2, 3].map(async () => {
      const meter = t.meter(limit, { during: beat });
      try {
        for (let n = 0; n < 6; n++) {
          const most = 0.2 + random(), held = await meter.reserve(most);
          for (let k = Math.floor(6 * random()); k > 0; k--) await beat();
          await held.settle(random() < 0.1 ? undefined : most * random());
        }
      } catch (e) { assert.ok(e instanceof CapReached, String(e)); stopped++; }
    }));
    waited += t.waits.length;
    assert.ok(t.state.most <= limit * 1e6 + 1e-6, `held ${t.state.most} of ${limit * 1e6}`);
    assert.equal(t.item["held_7_1"], 0);
  }
  assert.ok(waited > 50 && stopped > 50, `the orders tried reach both: ${waited} waits, ${stopped} stops`);
});
