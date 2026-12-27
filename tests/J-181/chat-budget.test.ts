// J-181 (ADR-0051 point 5, ADR-0021; changed by J-194: the paid runs count in the same table): the console's chat spends from its project's month. The owner, 2026-12-26: "We also
// want the console chat to bill against the same project budget".
//
//   src/run/chat-spend.ts      the table's name and item: one item per project and month, in millionths of a dollar;
//   src/console/chat-budget.ts startMessage(budget, { project, modelId, inputBytes, now }): sets aside the most a message may
//     cost, or says why not; held.called(usd | undefined) after each call; held.settle() gives back what was not spent
//   src/console/chat-ledger.ts chatLedger({ ddb, db, table }): spent, byRuns, reserve (one conditional write), settle
//   src/console/front.ts       FrontDeps gains budget?; POST /chat is refused before any model call when it does not fit
//   src/run/month-meter.ts     tableSpentUsd({ env, product, month, aws? }): what a paid run reads, with a role for that table only
// No network. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { factoryConsole } from "../../infra/stacks/factory-console.ts";
import { MAX_MODEL_CALLS, MAX_OUTPUT_TOKENS } from "../../src/console/chat.ts";
import { mostPerCall } from "../../src/console/chat-budget.ts";
import { chatLedger } from "../../src/console/chat-ledger.ts";
import { frontApp } from "../../src/console/front.ts";
import { COOKIE_NAME, issueSession } from "../../src/console/session.ts";
import { costUsd } from "../../src/console/spend.ts";
import { startWithinBudget } from "../../src/run/budget.ts";
import { spentUsdOf } from "../../src/run/chat-spend.ts";
import { tableSpentUsd } from "../../src/run/month-meter.ts";

const KEY = "k".repeat(16) + "0123456789abcdefghijklmnopqrstuv";
const OWNER_ID = 14298783;
const FACTORY = "tjgionet/minimum-viable-factory";
const GAME = "acme/game";
const MODEL = "us.anthropic.claude-sonnet-4-6";
const NOW = new Date("2026-12-26T12:00:00Z");
const USAGE = { inputTokens: 1000, outputTokens: 200 };
const CALL_USD = costUsd(MODEL, 1000, 200);
const near = (a: number, b: number, what = "") => assert.ok(Math.abs(a - b) < 1e-5, `${what} ${a} is not ${b}`);

// A table that keeps DynamoDB's rules for the three commands the ledger uses.
function table() {
  const items = new Map<string, number>();
  const command = (name: string) => class { name = name; input: any; constructor(input: any) { this.input = input; } };
  const ddb = { GetItemCommand: command("get"), UpdateItemCommand: command("update") };
  const state = { fails: false, writes: 0 };
  const db = { async send(c: any) {
    if (state.fails) throw new Error("down");
    const id = c.input.Key.id.S as string;
    const now = items.get(id);
    if (c.name === "get") { assert.equal(c.input.ConsistentRead, true); return now === undefined ? {} : { Item: { id: { S: id }, micros: { N: String(now) } } }; }
    const v = c.input.ExpressionAttributeValues;
    if (c.input.ConditionExpression !== undefined) assert.equal(c.input.ConditionExpression, "attribute_not_exists(#micros) OR #micros <= :room", "the table itself refuses what does not fit");
    if (c.input.ConditionExpression !== undefined && now !== undefined && now > Number(v[":room"].N)) throw Object.assign(new Error("no"), { name: "ConditionalCheckFailedException" });
    state.writes++;
    items.set(id, (now ?? 0) + Number(v[":usd"].N));
    return {};
  } };
  return { items, state, ledger: chatLedger({ ddb, db, table: "t" }) };
}

const budgetOf = (monthlyUsd: number, product = GAME) => [{ product, monthlyUsd, from: "2026-12", approvedBy: "owner", reason: "r", on: "2026-12-26" }];
const run = (costUsd: number) => ({ runId: "1#tests", startedAt: NOW, endedAt: NOW, endedBy: "x", usage: { calls: 1, tokens: 1, costUsd }, caps: { calls: 50, tokens: 1, costUsd: 3, deadline: NOW } }) as any;

function front(o: { budgets?: any[]; runs?: any[]; reply?: (n: number) => any[]; daySpent?: boolean; broken?: "budgets" | "runs" } = {}) {
  const t = table();
  const calls: any[] = [], logs: any[] = [];
  const orFail = <T,>(what: string, v: T) => { if (o.broken === what) throw new Error("down"); return v; };
  const deps: any = {
    config: { ownerId: OWNER_ID, clientId: "Iv1.x", repository: FACTORY, modelId: MODEL },
    secrets: async () => ({ signingKey: KEY, clientSecret: "s".repeat(32) }),
    drafts: { get: async () => undefined, put: async () => {} }, states: { consume: async () => true },
    meter: { canSpend: async () => o.daySpent !== true, reserve: async () => true, record: async () => {} },
    model: (input: any) => { calls.push(input); const events = (o.reply ?? (() => [{ contentBlockDelta: { delta: { text: "hello" } } }, { metadata: { usage: USAGE } }]))(calls.length); return (async function* () { for (const e of events) { if (e instanceof Error) throw e; yield e; } })(); },
    github: () => { throw new Error("GitHub is not called"); }, now: () => NOW, newId: () => "11111111-1111-4111-8111-111111111111", log: (l: string) => logs.push(JSON.parse(l)),
    status: { source: { stateFile: async () => undefined, actionsRuns: async () => [] }, repository: GAME, requiredChecks: ["integration"] },
    projects: { list: async () => [GAME, "acme/other"], open: () => ({ status: { stateFile: async () => undefined, actionsRuns: async () => [], productFile: async () => undefined }, results: {} }), budgets: async () => o.budgets ?? budgetOf(10) },
    budget: { ledger: t.ledger, budgets: async () => orFail("budgets", o.budgets ?? budgetOf(10)), runs: async () => orFail("runs", o.runs ?? []) },
  };
  const request = async (method: string, path: string, body?: unknown, query: Record<string, string> = {}) => {
    let head: any; let text = "";
    await frontApp(deps)({ rawPath: path, rawQueryString: "", queryStringParameters: query, cookies: [`${COOKIE_NAME}=${issueSession(KEY, OWNER_ID, NOW)}`], headers: { "content-type": "application/json" }, isBase64Encoded: false,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }), requestContext: { http: { method, path } } }, (h: any) => { head = h; return { write: (c: string) => { text += c; }, end: () => {} }; });
    return { status: head.statusCode as number, body: text };
  };
  return { ...t, calls, logs, request, say: (project: unknown = GAME, text = "A card game") => request("POST", "/chat", { text, ...(project === undefined ? {} : { project }) }), spent: () => t.ledger.spent(GAME, "2026-12") };
}
const WRITE = { contentBlockStart: { contentBlockIndex: 0, start: { toolUse: { toolUseId: "t", name: "other" } } } };
const STOP_FOR_TOOL = [WRITE, { contentBlockStop: { contentBlockIndex: 0 } }, { messageStop: { stopReason: "tool_use" } }, { metadata: { usage: USAGE } }];

test("every model call of a message counts in its project's month, and what was set aside and not spent is given back", async () => {
  const f = front({ reply: (n) => (n < 3 ? STOP_FOR_TOOL : [{ contentBlockDelta: { delta: { text: "done" } } }, { metadata: { usage: USAGE } }]) });
  assert.equal((await f.say()).status, 200);
  assert.equal(f.calls.length, 3);
  near(await f.spent(), 3 * CALL_USD);
  assert.deepEqual([...f.items.keys()], ["acme/game#2026-12"]);
  await f.say("Acme/Game");
  near(await f.spent(), 4 * CALL_USD, "the same project, however its name is written");
});

test("a call that fails counts: what it reported, or the most it could cost when it reported nothing", async () => {
  const reported = front({ reply: () => [{ metadata: { usage: USAGE } }, new Error("cut")] });
  await reported.say();
  near(await reported.spent(), CALL_USD);
  const silent = front({ reply: () => [new Error("cut")] });
  assert.equal((await silent.say()).status, 200);
  const spent = await silent.spent();
  assert.ok(spent > costUsd(MODEL, 0, MAX_OUTPUT_TOKENS), `a whole reply and more, not ${spent}`);
});

test("a message is refused before any model call, and says why, with no project, no budget, or too little left", async () => {
  for (const [o, project, status, says] of [
    [{}, null, 400, /project/i],
    [{ budgets: [] }, GAME, 402, /acme\/game has no budget for 2026-12/],
    [{ budgets: budgetOf(10, "acme/other") }, GAME, 402, /has no budget/],
    [{ budgets: budgetOf(0.01) }, GAME, 402, /may cost up to \$\d.*\$0\.01 budget/s],
    [{ runs: [run(9.99)] }, GAME, 402, /\$9\.99 is spent/],
  ] as const) {
    const f = front(o as any);
    const r = await f.say(project);
    assert.equal(r.status, status, r.body);
    assert.match(r.body, says);
    assert.deepEqual([f.calls.length, f.state.writes], [0, 0]);
  }
});

test("if the budget, the runs or the month's spending cannot be read, nothing is spent", async () => {
  for (const broken of ["budgets", "runs", "ledger"] as const) {
    const f = front(broken === "ledger" ? {} : { broken });
    if (broken === "ledger") f.state.fails = true;
    const r = await f.say();
    assert.equal(r.status, 503, broken);
    assert.match(r.body, /could not be read, so nothing was spent/);
    assert.equal(f.calls.length, 0);
    assert.ok(f.logs.some((l) => l.reason === "budget_unreadable"));
  }
});

test("the most a message may cost bounds every call it can make, and two messages at once cannot both take the last of it", async () => {
  const bytes = 5_000;
  const most = mostPerCall(MODEL, bytes);
  assert.equal(most.length, MAX_MODEL_CALLS);
  most.forEach((m, i) => assert.ok(m >= costUsd(MODEL, 0, MAX_OUTPUT_TOKENS, { readTokens: 0, writeTokens: bytes + i * MAX_OUTPUT_TOKENS, ttl: "1h" }), `call ${i + 1}`));
  const f = front();
  await f.say();
  assert.deepEqual(f.calls[0].inferenceConfig, { maxTokens: MAX_OUTPUT_TOKENS }, "the model is held to it");
  const { ledger } = table();
  assert.deepEqual((await Promise.all([ledger.reserve(GAME, "2026-12", 0.6, 1), ledger.reserve(GAME, "2026-12", 0.6, 1)])).sort(), [false, true]);
  near(await ledger.spent(GAME, "2026-12"), 0.6);
  assert.equal(await ledger.reserve(GAME, "2026-12", 0.4, 1), true, "exactly what is left fits");
  assert.equal(await ledger.reserve(GAME, "2027-01", 0.6, 1), true, "each month starts from zero");
});

test("the daily cap still holds, and is checked before the project's month", async () => {
  const f = front({ daySpent: true });
  assert.equal((await f.say()).status, 429);
  assert.deepEqual([f.calls.length, f.state.writes], [0, 0]);
});

test("the factory manager sees what the chat has spent, in the project's total", async () => {
  const f = front({ runs: [] });
  await f.ledger.reserve(GAME, "2026-12", 2.5, 10);
  const page = (await f.request("GET", "/", undefined, { view: "manager" })).body;
  assert.match(page, /data-spent-usd="2\.50?"[^>]*data-chat-usd="2\.50"/);
});

test("each paid job of the paid group is told which role counts its spending", () => {
  for (const name of ["build-job", "design-review", "product-owner", "product-owner-revise", "reviewer"]) {
    const yml = readFileSync(new URL(`../../.github/workflows/${name}.yml`, import.meta.url), "utf8");
    const paid = (yml.match(/environment: factory-agents/g) ?? []).length;
    assert.ok(yml.includes("group: paid-run") && paid > 0);
    assert.equal((yml.match(/CHAT_SPEND_ROLE_ARN: \$\{\{ vars\.FACTORY_CHAT_SPEND_ROLE_ARN \}\}/g) ?? []).length, paid, name);
  }
});

test("a paid run counts what the chat has spent, and does not start if it cannot read it", () => {
  const start = (chatUsd: number) => startWithinBudget({ product: GAME, budgets: budgetOf(10), runs: [run(3)], tableUsd: chatUsd, now: NOW });
  assert.equal(start(4).left, 3);
  assert.throws(() => start(7), /budget/);

  const env = { CHAT_SPEND_ROLE_ARN: "arn:aws:iam::123456789012:role/reader", AWS_ROLE_ARN: "arn:aws:iam::123456789012:role/agents", AWS_REGION: "us-east-1" };
  const asked: any[] = [];
  const read = (r: any, e: any = env) => tableSpentUsd({ env: e, product: "Acme/Game", month: "2026-12", aws: (args, used) => { asked.push([args, used]); return { status: 0, stdout: "", stderr: "", ...r }; } });
  assert.equal(read({ stdout: JSON.stringify({ Item: { micros: { N: "2500000" } } }) }), 2.5);
  assert.equal(asked[0][1].AWS_ROLE_ARN, env.CHAT_SPEND_ROLE_ARN, "as the role for this table only");
  assert.ok(asked[0][0].includes(JSON.stringify({ id: { S: "acme/game#2026-12" } })) && asked[0][0].includes("--consistent-read"));
  assert.equal(read({}), 0, "nothing spent yet");
  assert.throws(() => read({ status: 254, stderr: "AccessDenied" }), /could not be read: AccessDenied/);
  assert.throws(() => read({ stdout: "{" }));
  assert.throws(() => read({}, { ...env, CHAT_SPEND_ROLE_ARN: "" }), /CHAT_SPEND_ROLE_ARN/);
  for (const bad of [{}, { micros: { N: "x" } }, { micros: { N: "-1" } }]) assert.throws(() => spentUsdOf(bad));
  assert.match(readFileSync(new URL("../../src/run/budget-check.ts", import.meta.url), "utf8"), /tableUsd = tableSpentUsd\([\s\S]*startWithinBudget\([^\n]*tableUsd/);
});

test("deployed, front may write that table and nothing new besides, and the paid runs may only read it and add to it", () => {
  const MODEL_ARN = `arn:aws:bedrock:us-east-1:123456789012:inference-profile/${MODEL}`;
  const SUBJECT = "repo:acme@1/factory@2:environment:factory-agents";
  const make = (chatSpend?: any, everyProject = true) => (factoryConsole({
    region: "us-east-1", accountId: "123456789012", modelIds: [MODEL_ARN], frontReservedConcurrency: 2, ...(chatSpend ? { chatSpend } : {}),
    front: { ownerId: OWNER_ID, clientId: "Iv1.x", repository: FACTORY, chatModelId: MODEL_ARN, status: { repository: GAME, requiredChecks: ["integration"], everyProject } },
  } as any) as any).Resources;
  const spend = { agentSubject: SUBJECT };
  const r = make(spend), before = make();
  const statements = (role: any) => role.Properties.Policies.flatMap((p: any) => p.PolicyDocument.Statement);
  const TABLE = { "Fn::GetAtt": ["ChatSpendTable", "Arn"] };
  const added = statements(r.FrontRole).filter((s: any) => !statements(before.FrontRole).some((b: any) => JSON.stringify(b) === JSON.stringify(s)));
  assert.deepEqual(added, [{ Effect: "Allow", Action: ["dynamodb:GetItem", "dynamodb:UpdateItem"], Resource: TABLE }]);
  assert.deepEqual(r.PusherRole, before.PusherRole);
  assert.deepEqual(statements(r.MonthSpendRole), [{ Effect: "Allow", Action: ["dynamodb:GetItem", "dynamodb:UpdateItem"], Resource: TABLE }]);
  const trust = r.MonthSpendRole.Properties.AssumeRolePolicyDocument.Statement;
  assert.deepEqual(trust.map((s: any) => [s.Action, s.Condition.StringEquals["token.actions.githubusercontent.com:sub"]]), [["sts:AssumeRoleWithWebIdentity", SUBJECT]]);
  assert.equal(r.ChatSpendTable.DeletionPolicy, "Retain");
  assert.equal(r.FrontFunction.Properties.Environment.Variables.RUN_CAP_USD, undefined);
  assert.throws(() => make(spend, false), /everyProject/);
  assert.throws(() => make({ agentSubject: "repo:acme/*:environment:factory-agents" }));
});
