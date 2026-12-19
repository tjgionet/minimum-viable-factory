// J-707: Console spend is capped and every call is traced (PRD-007, ADR-0012, ADR-0021 points 7 and 9, ADR-0008).
// front enforces a per-day cap on model calls and tokens. Over the cap, a chat is refused with a clear message
// before any model call, and a conversation that reaches the cap partway stops with the same message. Every model
// call leaves one log line with its draft, model, prompt and reply hashes, tokens and cost.
// No network or AWS calls: the model, the meter and DynamoDB are faked.
// Locked once merged: an implementation pull request may not change it (ADR-0005).
//
// The implementation is src/console/spend.ts. It exports:
//   DAILY_CAPS                 { calls, tokens } per UTC day
//   PRICES_PER_MTOK            USD per million input and output tokens, by model ID (the part after the last "/")
//   costUsd(modelId, inputTokens, outputTokens) -> number          throws for a model with no price
//   dayOf(now) -> "YYYY-MM-DD" (UTC)
//   SPEND_CAP_REACHED          the name of the error a capped call throws
//   meteredModel({ model, meter, draftId, now, log }) -> Model
//     before each call, meter.reserve(day) must resolve true; after it, meter.record(day, tokens) and one log line
// A meter is { canSpend(day) -> Promise<boolean>, reserve(day) -> Promise<boolean>, record(day, tokens) -> Promise<void> }.
// frontApp (src/console/front.ts) takes an optional meter; the deployed front (src/console/lambda-front.ts) always
// has one, kept in the drafts table.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import vm from "node:vm";
import * as nodeCrypto from "node:crypto";
import { DAILY_CAPS, PRICES_PER_MTOK, costUsd, dayOf, SPEND_CAP_REACHED, meteredModel } from "../../src/console/spend.ts";
import { frontApp } from "../../src/console/front.ts";
import { issueSession, COOKIE_NAME } from "../../src/console/session.ts";
import { factoryConsole } from "../../infra/stacks/factory-console.ts";

const MODEL = "arn:aws:bedrock:us-east-1:123456789012:inference-profile/us.anthropic.claude-sonnet-4-6";
const T0 = new Date("2026-12-19T12:00:00Z");
const DRAFT = "3f2b8c1e-9a4d-4e2f-8b6a-1c2d3e4f5a6b";
const KEY = "k".repeat(16) + "0123456789abcdefghijklmnopqrstuv";
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

const turn = (text: string, inputTokens: number, outputTokens: number, stopReason = "end_turn") => [
  { contentBlockDelta: { contentBlockIndex: 0, delta: { text } } },
  { messageStop: { stopReason } },
  { metadata: { usage: { inputTokens, outputTokens, totalTokens: inputTokens + outputTokens } } },
];

function memoryMeter(o: { calls?: number; tokens?: number } = {}) {
  const days = new Map<string, { calls: number; tokens: number }>();
  const row = (d: string) => days.get(d) ?? { calls: 0, tokens: 0 };
  if (o.calls !== undefined || o.tokens !== undefined) days.set(dayOf(T0), { calls: o.calls ?? 0, tokens: o.tokens ?? 0 });
  const under = (d: string) => row(d).calls < DAILY_CAPS.calls && row(d).tokens < DAILY_CAPS.tokens;
  return {
    days,
    async canSpend(d: string) { return under(d); },
    async reserve(d: string) { if (!under(d)) return false; days.set(d, { ...row(d), calls: row(d).calls + 1 }); return true; },
    async record(d: string, tokens: number) { days.set(d, { ...row(d), tokens: row(d).tokens + tokens }); },
  };
}

test("the daily caps are set, and keep a day's worst case to a few dollars", () => {
  assert.ok(Number.isInteger(DAILY_CAPS.calls) && DAILY_CAPS.calls >= 10 && DAILY_CAPS.calls <= 500);
  assert.ok(Number.isInteger(DAILY_CAPS.tokens) && DAILY_CAPS.tokens >= 50_000 && DAILY_CAPS.tokens <= 2_000_000);
  // Every token priced as output, the dearest kind, a full day stays under US$10, the monthly budget alert.
  assert.ok(costUsd(MODEL, 0, DAILY_CAPS.tokens) < 10);
  assert.ok(Object.isFrozen(DAILY_CAPS));
});

test("cost is computed from the pinned model's price, and an unpriced model is refused", () => {
  const p = PRICES_PER_MTOK["us.anthropic.claude-sonnet-4-6"]!;
  assert.ok(p.input > 0 && p.output > p.input);
  assert.equal(costUsd(MODEL, 1_000_000, 0), p.input);
  assert.equal(costUsd(MODEL, 0, 1_000_000), p.output);
  assert.ok(Math.abs(costUsd(MODEL, 1000, 500) - (1000 * p.input + 500 * p.output) / 1_000_000) < 1e-12);
  assert.throws(() => costUsd("arn:aws:bedrock:us-east-1:123456789012:inference-profile/us.example.unpriced-model", 1, 1));
});

test("the day is the UTC calendar day", () => {
  assert.equal(dayOf(new Date("2026-12-19T23:59:59Z")), "2026-12-19");
  assert.equal(dayOf(new Date("2026-12-20T00:00:00Z")), "2026-12-20");
});

function scripted(turns: any[][]) {
  const inputs: any[] = [];
  return {
    inputs,
    model: (input: any) => {
      inputs.push(input);
      const events = turns[inputs.length - 1] ?? [];
      return (async function* () { for (const e of events) yield e; })();
    },
  };
}

test("every model call leaves one complete log line: draft, model, prompt and reply hashes, tokens, cost", async () => {
  const m = scripted([turn("Hello.", 120, 30), turn("Again.", 200, 40)]);
  const meter = memoryMeter();
  const lines: string[] = [];
  const metered = meteredModel({ model: m.model, meter, draftId: DRAFT, now: () => T0, log: (l) => void lines.push(l) });
  for (const message of ["first", "second"]) {
    const input = { modelId: MODEL, system: [{ text: "s" }], messages: [{ role: "user", content: [{ text: message }] }], toolConfig: { tools: [] } };
    const got: any[] = [];
    for await (const e of metered(input as any)) got.push(e);
    assert.ok(got.length >= 2, "the events pass through");
  }
  const records = lines.map((l) => JSON.parse(l));
  assert.equal(records.length, 2, "one line per call");
  for (const [i, r] of records.entries()) {
    assert.equal(r.fn, "front");
    assert.equal(r.event, "model_call");
    assert.equal(r.draft, DRAFT);
    assert.equal(r.model, MODEL);
    assert.match(r.promptSha256, /^[0-9a-f]{64}$/);
    assert.match(r.replySha256, /^[0-9a-f]{64}$/);
    assert.equal(r.replySha256, sha(["Hello.", "Again."][i]!), "the reply hash is of the reply's text");
    assert.equal(r.inputTokens, [120, 200][i]);
    assert.equal(r.outputTokens, [30, 40][i]);
    assert.equal(r.costUsd, costUsd(MODEL, [120, 200][i]!, [30, 40][i]!));
    assert.equal(r.stopReason, "end_turn");
  }
  assert.notEqual(records[0].promptSha256, records[1].promptSha256, "the prompt hash changes with the prompt");
  assert.ok(!lines.join("\n").includes("first") && !lines.join("\n").includes("Hello."), "hashes only: no prompt or reply text");
  assert.deepEqual(meter.days.get(dayOf(T0)), { calls: 2, tokens: 120 + 30 + 200 + 40 });
});

test("a call over the cap is refused before the model is called, and nothing is recorded", async () => {
  for (const over of [{ calls: DAILY_CAPS.calls }, { tokens: DAILY_CAPS.tokens }]) {
    const m = scripted([turn("x", 1, 1)]);
    const meter = memoryMeter(over);
    const lines: string[] = [];
    const metered = meteredModel({ model: m.model, meter, draftId: DRAFT, now: () => T0, log: (l) => void lines.push(l) });
    await assert.rejects(
      (async () => { for await (const _ of metered({ modelId: MODEL, system: [], messages: [], toolConfig: { tools: [] } } as any)) void _; })(),
      (e: Error) => e.name === SPEND_CAP_REACHED,
    );
    assert.equal(m.inputs.length, 0, JSON.stringify(over));
  }
});

// front with a meter: the chat route.
function front(meter: ReturnType<typeof memoryMeter>, turns: any[][]) {
  const m = scripted(turns);
  const lines: string[] = [];
  const rows = new Map<string, any>();
  const handle = frontApp({
    config: { ownerId: 14298783, clientId: "Iv1.x", repository: "tjgionet/minimum-viable-factory", modelId: MODEL },
    secrets: async () => ({ signingKey: KEY, clientSecret: "c".repeat(32) }),
    drafts: { async get(id: string) { return rows.get(id); }, async put(d: any) { rows.set(d.id, structuredClone(d)); } },
    states: { async consume() { return true; } },
    model: m.model as any,
    github: () => ({ async exchangeCode() { return ""; }, async getUser() { return { id: 0, login: "" }; } }),
    now: () => T0,
    newId: () => DRAFT,
    log: (l: string) => void lines.push(l),
    meter,
  } as any);
  return { handle, lines, m };
}

async function chatOnce(h: ReturnType<typeof front>) {
  let status = 0;
  let body = "";
  await h.handle(
    {
      rawPath: "/chat", cookies: [`${COOKIE_NAME}=${issueSession(KEY, 14298783, T0)}`], headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "hello" }), isBase64Encoded: false, requestContext: { http: { method: "POST", path: "/chat" } },
    },
    (head: any) => { status = head.statusCode; return { write: (c: string) => void (body += c), end: () => {} }; },
  );
  return { status, body };
}

test("a chat on a day over the cap is refused with a clear message, before the model is called", async () => {
  const h = front(memoryMeter({ calls: DAILY_CAPS.calls }), [turn("x", 1, 1)]);
  const r = await chatOnce(h);
  assert.equal(r.status, 429);
  assert.match(r.body, /limit/i);
  assert.match(r.body, /UTC/);
  assert.equal(h.m.inputs.length, 0);
  const refusal = h.lines.map((l) => JSON.parse(l)).find((e) => e.outcome === "refused");
  assert.equal(refusal?.reason, "spend_cap");
});

test("a conversation that reaches the cap partway stops with the same message", async () => {
  // One call left today; the model asks for a tool, so the second call would go over.
  const meter = memoryMeter({ calls: DAILY_CAPS.calls - 1 });
  const toolTurn = [
    { contentBlockStart: { contentBlockIndex: 0, start: { toolUse: { toolUseId: "t1", name: "write_draft" } } } },
    { contentBlockDelta: { contentBlockIndex: 0, delta: { toolUse: { input: JSON.stringify({ path: "outcomes/x.md", content: "x" }) } } } },
    { contentBlockStop: { contentBlockIndex: 0 } },
    { messageStop: { stopReason: "tool_use" } },
    { metadata: { usage: { inputTokens: 10, outputTokens: 10, totalTokens: 20 } } },
  ];
  const h = front(meter, [toolTurn, turn("never", 1, 1)]);
  const r = await chatOnce(h);
  assert.equal(r.status, 200, "the reply had started");
  assert.equal(h.m.inputs.length, 1, "the second call was not made");
  assert.match(r.body, /limit/i);
  assert.ok(h.lines.some((l) => JSON.parse(l).reason === "spend_cap"));
});

// The deployed front: its meter is in the drafts table, as one item per day, changed by an atomic update.
test("the deployed front keeps its meter in the drafts table and refuses when the day's count is at the cap", async () => {
  const source = factoryConsole({
    region: "us-east-1", accountId: "123456789012", modelIds: [MODEL], frontReservedConcurrency: 2,
    front: { ownerId: 14298783, clientId: "Iv1.x", repository: "tjgionet/minimum-viable-factory", chatModelId: MODEL },
  }).Resources.FrontFunction!.Properties.Code.ZipFile as string;

  const sent: { command: string; input: any }[] = [];
  const atCap = { calls: { N: String(DAILY_CAPS.calls) }, tokens: { N: "0" } };
  const cls = (n: string) => ({ [n]: class { input: any; constructor(i: any) { this.input = i; } } })[n]!;
  const client = class {
    async send(cmd: any) {
      const name = cmd.constructor.name;
      sent.push({ command: name, input: cmd.input });
      if (name === "GetSecretValueCommand") return { SecretString: cmd.input.SecretId === "arn:signing" ? KEY : "c".repeat(32) };
      if (name === "GetItemCommand") return String(cmd.input.Key.id.S).startsWith("spend#") ? { Item: atCap } : {};
      if (name === "UpdateItemCommand") { const e = new Error("over"); e.name = "ConditionalCheckFailedException"; throw e; }
      if (name === "ConverseStreamCommand") throw new Error("the model must not be called");
      return {};
    }
  };
  const modules: Record<string, any> = {
    "@aws-sdk/client-secrets-manager": { SecretsManagerClient: client, GetSecretValueCommand: cls("GetSecretValueCommand") },
    "@aws-sdk/client-dynamodb": { DynamoDBClient: client, GetItemCommand: cls("GetItemCommand"), PutItemCommand: cls("PutItemCommand"), UpdateItemCommand: cls("UpdateItemCommand") },
    "@aws-sdk/client-bedrock-runtime": { BedrockRuntimeClient: client, ConverseStreamCommand: cls("ConverseStreamCommand") },
  };
  const client_ = { prelude: undefined as any, body: "" };
  const awslambda = {
    streamifyResponse: (fn: any) => fn,
    HttpResponseStream: { from(_s: unknown, prelude: any) { client_.prelude = prelude; return { write: (c: any) => void (client_.body += String(c)), end() {} }; } },
  };
  const module = { exports: {} as any };
  const lines: string[] = [];
  vm.runInContext(source, vm.createContext({
    module, exports: module.exports, awslambda, Buffer, URL, URLSearchParams,
    require: (n: string) => (n === "node:crypto" ? nodeCrypto : modules[n]),
    process: { env: { DRAFTS_TABLE: "drafts", SIGNING_KEY_ARN: "arn:signing", CLIENT_SECRET_ARN: "arn:client", OWNER_ID: "14298783", GITHUB_CLIENT_ID: "Iv1.x", REPOSITORY: "tjgionet/minimum-viable-factory", MODEL_ID: MODEL } },
    console: { log: (l: string) => void lines.push(String(l)), error() {} }, fetch: async () => { throw new Error("no network"); },
  }), { filename: "index.js" });

  await module.exports.handler({
    rawPath: "/chat", cookies: [`${COOKIE_NAME}=${issueSession(KEY, 14298783, new Date())}`], headers: { "content-type": "application/json" },
    body: JSON.stringify({ text: "hello" }), isBase64Encoded: false, requestContext: { http: { method: "POST", path: "/chat" } },
  }, {}, {});
  assert.equal(client_.prelude?.statusCode, 429);
  assert.ok(!sent.some((x) => x.command === "ConverseStreamCommand"), "no model call");
  const reads = sent.filter((x) => x.command === "GetItemCommand" && String(x.input.Key.id.S).startsWith("spend#"));
  assert.ok(reads.length >= 1, "the day's count is read from the drafts table");
  for (const r of reads) {
    assert.equal(r.input.TableName, "drafts");
    assert.equal(r.input.Key.id.S, `spend#${dayOf(new Date())}`);
  }
});

test("the deployed front reserves a call with one conditional, atomic update of the day's count", async () => {
  // Read the update front sends when it is under the cap.
  const source = factoryConsole({
    region: "us-east-1", accountId: "123456789012", modelIds: [MODEL], frontReservedConcurrency: 2,
    front: { ownerId: 14298783, clientId: "Iv1.x", repository: "tjgionet/minimum-viable-factory", chatModelId: MODEL },
  }).Resources.FrontFunction!.Properties.Code.ZipFile as string;
  const sent: { command: string; input: any }[] = [];
  const cls = (n: string) => ({ [n]: class { input: any; constructor(i: any) { this.input = i; } } })[n]!;
  const client = class {
    async send(cmd: any) {
      const name = cmd.constructor.name;
      sent.push({ command: name, input: cmd.input });
      if (name === "GetSecretValueCommand") return { SecretString: cmd.input.SecretId === "arn:signing" ? KEY : "c".repeat(32) };
      if (name === "ConverseStreamCommand") {
        return { stream: (async function* () { yield* turn("Hi.", 50, 5); })() };
      }
      return {};
    }
  };
  const modules: Record<string, any> = {
    "@aws-sdk/client-secrets-manager": { SecretsManagerClient: client, GetSecretValueCommand: cls("GetSecretValueCommand") },
    "@aws-sdk/client-dynamodb": { DynamoDBClient: client, GetItemCommand: cls("GetItemCommand"), PutItemCommand: cls("PutItemCommand"), UpdateItemCommand: cls("UpdateItemCommand") },
    "@aws-sdk/client-bedrock-runtime": { BedrockRuntimeClient: client, ConverseStreamCommand: cls("ConverseStreamCommand") },
  };
  const out = { prelude: undefined as any, body: "" };
  const awslambda = {
    streamifyResponse: (fn: any) => fn,
    HttpResponseStream: { from(_s: unknown, prelude: any) { out.prelude = prelude; return { write: (c: any) => void (out.body += String(c)), end() {} }; } },
  };
  const module = { exports: {} as any };
  const lines: string[] = [];
  vm.runInContext(source, vm.createContext({
    module, exports: module.exports, awslambda, Buffer, URL, URLSearchParams,
    require: (n: string) => (n === "node:crypto" ? nodeCrypto : modules[n]),
    process: { env: { DRAFTS_TABLE: "drafts", SIGNING_KEY_ARN: "arn:signing", CLIENT_SECRET_ARN: "arn:client", OWNER_ID: "14298783", GITHUB_CLIENT_ID: "Iv1.x", REPOSITORY: "tjgionet/minimum-viable-factory", MODEL_ID: MODEL } },
    console: { log: (l: string) => void lines.push(String(l)), error() {} }, fetch: async () => { throw new Error("no network"); },
  }), { filename: "index.js" });
  await module.exports.handler({
    rawPath: "/chat", cookies: [`${COOKIE_NAME}=${issueSession(KEY, 14298783, new Date())}`], headers: { "content-type": "application/json" },
    body: JSON.stringify({ text: "hello" }), isBase64Encoded: false, requestContext: { http: { method: "POST", path: "/chat" } },
  }, {}, {});
  assert.equal(out.prelude?.statusCode, 200);
  const updates = sent.filter((x) => x.command === "UpdateItemCommand");
  const reserve = updates.find((u) => /calls/.test(u.input.UpdateExpression) && u.input.ConditionExpression);
  assert.ok(reserve, "a call is reserved by a conditional update");
  assert.equal(reserve!.input.TableName, "drafts");
  assert.equal(reserve!.input.Key.id.S, `spend#${dayOf(new Date())}`);
  assert.match(reserve!.input.UpdateExpression, /\bADD\b/, "an atomic add, not a read and a write");
  const record = updates.find((u) => u !== reserve && /tokens/.test(u.input.UpdateExpression));
  assert.ok(record, "the call's tokens are added after it");
  assert.match(record!.input.UpdateExpression, /\bADD\b/);
  assert.ok(sent.indexOf(reserve!) < sent.findIndex((x) => x.command === "ConverseStreamCommand"), "reserved before the model call");
  const calls = lines.map((l) => { try { return JSON.parse(l); } catch { return {}; } }).filter((e) => e.event === "model_call");
  assert.equal(calls.length, 1, "the deployed front logs the call");
  assert.equal(calls[0].inputTokens, 50);
});
