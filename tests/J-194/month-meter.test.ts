// J-194 (ADR-0051): a project's budget is its only limit in dollars. The owner, 2026-12-27, of the US$3 cap on a run: it "seems
// arbitrary and I propose removing it"; "I expect to hit the budget".
//   src/run/month-meter.ts  monthMeter({ env, product, month, limitUsd, aws? }).reserve(mostUsd): sets the most a call may cost
//                           aside in the table the chat uses too, or throws CapReached("budget"); settle(usd | undefined)
//                           counts what it cost in its place
//   src/run/run-ledger.ts   runLedger({ month }): every call is held to it before it is made; the record says it was counted,
//                           and, if one did not fit, cap "budget" and what it needed
//   src/run/bedrock-cli.ts  the model says the most a call may cost before it is made: mostUsd(request)
// No network. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { chatLedger } from "../../src/console/chat-ledger.ts";
import { costUsd } from "../../src/console/spend.ts";
import { meteredCall } from "../../src/product-owner/propose-run.ts";
import { bedrockCliModel } from "../../src/run/bedrock-cli.ts";
import { monthBudget } from "../../src/run/month-budget.ts";
import { monthMeter } from "../../src/run/month-meter.ts";
import { decodeRunRecord, encodeRunRecord, runLedger } from "../../src/run/run-ledger.ts";
import { CapReached, ModelCallError, type Model } from "../../src/run/run.ts";

const ROOT = new URL("../../", import.meta.url);
const GAME = "acme/game", MONTH = "2026-12", MODEL = "us.anthropic.claude-sonnet-4-6";
const NOW = new Date("2026-12-27T12:00:00Z");
const ENV = { CHAT_SPEND_ROLE_ARN: "arn:aws:iam::123456789012:role/month", AWS_ROLE_ARN: "arn:aws:iam::123456789012:role/agents", AWS_REGION: "us-east-1" };
const RUN_ID = "https://github.com/acme/factory/actions/runs/1/attempts/1#tests";
const CAPS = { calls: 50, tokens: 1e6, deadline: new Date("2026-12-27T13:00:00Z") };
const near = (a: number, b: number, what = "") => assert.ok(Math.abs(a - b) < 1e-5, `${what} ${a} is not ${b}`);

/** One table, reached as the runs reach it (the AWS CLI) and as the chat does (the SDK). */
function table() {
  const item: Record<string, number> = {};
  const state = { fails: undefined as string | undefined, envs: [] as any[] };
  const update = (input: any): "ok" | "refused" => {
    assert.deepEqual(input.Key, { id: { S: `${GAME}#${MONTH}` } });
    const v = input.ExpressionAttributeValues;
    if (input.ConditionExpression !== undefined && item["micros"] !== undefined && item["micros"] > Number(v[":room"].N)) return "refused";
    for (const name of Object.values(input.ExpressionAttributeNames as Record<string, string>)) item[name] = (item[name] ?? 0) + Number(v[":usd"].N);
    return "ok";
  };
  const read = () => (Object.keys(item).length === 0 ? {} : { Item: Object.fromEntries(Object.entries(item).map(([k, n]) => [k, { N: String(n) }])) });
  const aws = (args: string[], env: any) => {
    state.envs.push([args[1], env]);
    if (state.fails === args[1]) return { status: 254, stdout: "", stderr: "AccessDenied: no" };
    if (args[1] === "get-item") return { status: 0, stdout: JSON.stringify(read()), stderr: "" };
    return update(JSON.parse(args[args.indexOf("--cli-input-json") + 1]!)) === "ok" ? { status: 0, stdout: "", stderr: "" }
      : { status: 254, stdout: "", stderr: "An error occurred (ConditionalCheckFailedException) when calling the UpdateItem operation: The conditional request failed" };
  };
  const command = (name: string) => class { name = name; input: any; constructor(input: any) { this.input = input; } };
  const db = { async send(c: any) {
    if (c.name === "get") return read();
    if (update(c.input) === "refused") throw Object.assign(new Error("no"), { name: "ConditionalCheckFailedException" });
    return {};
  } };
  const lines: string[] = [];
  return { item, state, lines, spent: () => (item["micros"] ?? 0) / 1e6, chat: chatLedger({ ddb: { GetItemCommand: command("get"), UpdateItemCommand: command("update") }, db, table: "t" }),
    meter: (limitUsd: number) => monthMeter({ env: ENV, product: "Acme/Game", month: MONTH, limitUsd, aws, log: (l) => lines.push(l) }) };
}

/** A model whose call may cost $1 and costs what it is told to, or fails. */
function model(...costs: (number | Error)[]): Model & { made: number } {
  const m = Object.assign(async () => {
    const c = costs[Math.min(m.made++, costs.length - 1)]!;
    if (c instanceof Error) throw c;
    return { output: "ok", tokens: 10, costUsd: c };
  }, { made: 0, mostUsd: () => 1 });
  return m;
}
const REQUEST = { intentId: "I", prompt: "p" };

test("a run stops before the first call that does not fit the month, and its record says so", async () => {
  const t = table(), m = model(0.4), writes: string[] = [];
  const ledger = runLedger({ model: m, month: t.meter(2), runId: RUN_ID, caps: CAPS, now: () => NOW, write: (r) => writes.push(r) });
  const { call, usage } = meteredCall(ledger.model, CAPS, () => NOW, () => {});
  for (let i = 0; i < 3; i++) await call(REQUEST);
  near(t.spent(), 1.2);
  await assert.rejects(call(REQUEST), (e: unknown) => e instanceof CapReached && e.cap === "budget" && /may cost up to \$1\.00, and \$0\.80 is left of acme\/game's budget for 2026-12/i.test(e.why));
  assert.deepEqual([m.made, usage.calls, ledger.usage.calls], [3, 3, 3], "a call that is not made is not counted");
  near(t.spent(), 1.2, "and spends nothing");
  await t.chat.settle(GAME, MONTH, 1.2, 0);
  await assert.rejects(call(REQUEST), CapReached, "once stopped, the run stays stopped");
  // Whatever the agent makes of it, the record says why the run ended, and what it had spent.
  ledger.finish("no-progress");
  const record = decodeRunRecord(writes.at(-1)!);
  assert.deepEqual([record.endedBy, record.cap, record.needsUsd, record.counted, record.usage.calls], ["cap", "budget", 1, true, 3]);
  near(record.usage.costUsd, 1.2);
});

test("a run whose first call does not fit makes none, and still says what it needed", async () => {
  const t = table(), m = model(0.4), writes: string[] = [];
  const ledger = runLedger({ model: m, month: t.meter(0.9), runId: RUN_ID, caps: CAPS, now: () => NOW, write: (r) => writes.push(r) });
  await assert.rejects(ledger.model(REQUEST), CapReached);
  ledger.finish("cap");
  assert.deepEqual([m.made, writes.length, decodeRunRecord(writes[0]!).needsUsd], [0, 1, 1]);
  assert.deepEqual(t.item, {});
});

test("runs and chat together never pass the budget, and each part is known", async () => {
  const t = table(), run = t.meter(2);
  const held = await run.reserve(1);
  assert.equal(await t.chat.reserve(GAME, MONTH, 1.01, 2), false, "a run's call under way holds its money");
  assert.equal(await t.chat.reserve(GAME, MONTH, 1, 2), true);
  await assert.rejects(run.reserve(0.01), CapReached);
  await held.settle(0.25);
  await t.chat.settle(GAME, MONTH, 1, 0.5);
  near(await t.chat.spent(GAME, MONTH), 0.75);
  near(await t.chat.byRuns(GAME, MONTH), 0.25);
  await run.reserve(1.25);
  near(t.spent(), 2, "exactly what is left fits");
});

test("a call of unknown cost, or a run that dies in it, counts as the most it could have cost", async () => {
  const t = table();
  const ledger = (m: Model) => runLedger({ model: m, month: t.meter(10), runId: RUN_ID, caps: CAPS, now: () => NOW, write: () => {} });
  await assert.rejects(ledger(model(new ModelCallError("timed out"))).model(REQUEST));
  near(t.spent(), 1);
  await assert.rejects(ledger(model(new Error("not JSON"))).model(REQUEST));
  near(t.spent(), 2);
  await assert.rejects(ledger(model(new ModelCallError("cut", { tokens: 5, costUsd: 0.3 }))).model(REQUEST));
  near(t.spent(), 2.3, "what it reported");
  await t.meter(10).reserve(1);
  near(t.spent(), 3.3, "nothing settles it");
});

test("if the month cannot be written no call is made; if what is left over cannot be given back, it stays counted", async () => {
  const t = table(), m = model(0.4);
  const ledger = runLedger({ model: m, month: t.meter(10), runId: RUN_ID, caps: CAPS, now: () => NOW, write: () => {} });
  t.state.fails = "update-item";
  await assert.rejects(ledger.model(REQUEST), /could not be written: AccessDenied/);
  assert.deepEqual([m.made, t.item], [0, {}]);
  t.state.fails = undefined;
  const held = await t.meter(10).reserve(1);
  t.state.fails = "update-item";
  await held.settle(0.4);
  near(t.spent(), 1);
  assert.match(t.lines.join(), /stays counted/);
  assert.ok(t.state.envs.every(([, e]) => e.AWS_ROLE_ARN === ENV.CHAT_SPEND_ROLE_ARN), "as the role for this table only");
  assert.equal(t.state.envs.at(-1)[1].AWS_MAX_ATTEMPTS, "1", "money is never given back twice");
  assert.throws(() => monthMeter({ env: {}, product: GAME, month: MONTH, limitUsd: 1 }), /CHAT_SPEND_ROLE_ARN/);
  assert.throws(() => runLedger({ model: async () => ({ output: "", tokens: 0, costUsd: 0 }), month: t.meter(1), runId: RUN_ID, caps: CAPS, now: () => NOW, write: () => {} }), /most/);
});

test("the model bounds each call before it is made: its text, its images, its tools and its longest reply", () => {
  const m = bedrockCliModel({ modelId: MODEL, region: "us-east-1", maxTokens: 1000, exec: () => assert.fail("no call is made") });
  const most = (request: object) => m.mostUsd!({ intentId: "I", prompt: "", ...request });
  const text = (n: number) => costUsd(MODEL, 0, 1000, { readTokens: 0, writeTokens: n });
  assert.ok(most({ prompt: "é".repeat(5_000) }) >= text(10_000), "no text has more tokens than bytes");
  const png = { format: "png" as const, bytes: new Uint8Array(3_000_000) };
  assert.ok(most({ images: [png] }) - most({}) >= text(1_600) - text(0) && most({ images: [png] }) - most({}) < 0.05, "an image counts as an image, not as its bytes");
  const turn = { calls: [{ id: "a", name: "read", input: {} }], results: [{ id: "a", text: "x".repeat(20_000), images: [png] }] };
  const tools = [{ name: "read", description: "d".repeat(3_000), schema: {} }];
  assert.ok(most({ tools, turns: [turn] }) >= text(23_000));
});

test("a run that the table counts is not added again from its record, and an older one still is", () => {
  const run = (costUsd: number, counted?: true) => ({ runId: `${costUsd}`, startedAt: NOW, endedAt: NOW, endedBy: "frontier-empty" as const, usage: { calls: 1, tokens: 1, costUsd }, caps: CAPS, ...(counted ? { counted } : {}) });
  const budgets = [{ product: GAME, monthlyUsd: 10, from: MONTH, approvedBy: "owner", reason: "r", on: "2026-12-01" }];
  assert.deepEqual(monthBudget({ product: GAME, budgets, runs: [run(1), run(2, true)], tableUsd: 2.5, now: NOW }), { month: MONTH, budget: 10, spent: 3.5, left: 6.5 });
  const old = { ...run(1), runId: RUN_ID, caps: { ...CAPS, costUsd: 3 } };
  assert.deepEqual(decodeRunRecord(encodeRunRecord(old)), old, "its record can still be read");
});

test("nothing names a cap in dollars, and every agent of a project is held to its month", () => {
  const files = ["src", ".github/workflows", "infra/stacks"].flatMap((d) => readdirSync(new URL(`${d}/`, ROOT), { recursive: true, encoding: "utf8" }).filter((f) => /\.(ts|yml)$/.test(f)).map((f) => `${d}/${f}`));
  const text = (f: string) => readFileSync(new URL(f, ROOT), "utf8");
  for (const f of [...files, "infra/deploy-cli.ts", "SETUP.md"]) assert.doesNotMatch(text(f), /CAP_COST|RUN_CAP_USD|runCapUsd|run-cap-usd/, f);
  const agents = files.filter((f) => f.endsWith("-cli.ts") && text(f).includes("githubLedger("));
  assert.ok(agents.length >= 6);
  for (const f of agents) assert.match(text(f), /const month = await requireBudget\([\s\S]*= githubLedger\(\{ env, role: [^,]+, month,/, f);
});
