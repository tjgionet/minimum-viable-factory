// J-703 (part A): the owner sees the exact outcome file as a diff and approves it; front passes the approval to
// pusher (PRD-007, ADR-0014 point 1, ADR-0021 points 4 and 5).
// GET /draft?id= returns the draft's exact text, its SHA-256 and the diff the page shows. POST /approve sends the
// draft ID and that hash, with the owner's session, to pusher, and returns what pusher says. The model has no part
// in this path. The stack gives pusher its code, its app ID and nothing more.
// No network, AWS or GitHub calls.
// Locked once merged: an implementation pull request may not change it (ADR-0005).
//
// The implementation: src/console/front.ts (frontApp takes an optional approve(request) -> Promise<result>),
// src/console/lambda-front.ts (approve invokes the pusher function), src/console/lambda-pusher.ts
// (makePusherHandler({ require, env, fetch, log })), and infra/stacks/factory-console.ts (ConsoleConfig.pusher?:
// { appId }, which needs front's config too).
import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import * as nodeCrypto from "node:crypto";
import { frontApp } from "../../src/console/front.ts";
import { issueSession, COOKIE_NAME, REASONS } from "../../src/console/session.ts";
import { sha256Hex, newFileDiff } from "../../src/console/pusher.ts";
import { CHAT_TOOLS } from "../../src/console/chat.ts";
import { factoryConsole } from "../../infra/stacks/factory-console.ts";

const KEY = "k".repeat(16) + "0123456789abcdefghijklmnopqrstuv";
const OWNER = 14298783;
const T0 = new Date("2026-12-19T12:00:00Z");
const DRAFT_ID = "3f2b8c1e-9a4d-4e2f-8b6a-1c2d3e4f5a6b";
const MODEL = "arn:aws:bedrock:us-east-1:123456789012:inference-profile/us.anthropic.claude-sonnet-4-6";
const CONTENT = "# T\n\nPersonas: Fan\nRepository: tjgionet/hp-trivia\n\n## Done when\n- It works.\n";
const SHA = sha256Hex(CONTENT);

function world(o: { approve?: (r: any) => Promise<any>; stored?: any } = {}) {
  const lines: string[] = [];
  const modelCalls: unknown[] = [];
  const stored = o.stored ?? { id: DRAFT_ID, path: "outcomes/t.md", content: CONTENT, conversation: [], updatedAt: T0.toISOString() };
  const deps: any = {
    config: { ownerId: OWNER, clientId: "Iv1.x", repository: "tjgionet/minimum-viable-factory", modelId: MODEL },
    secrets: async () => ({ signingKey: KEY, clientSecret: "c".repeat(32) }),
    drafts: { async get(id: string) { return id === DRAFT_ID ? structuredClone(stored) : undefined; }, async put() {} },
    states: { async consume() { return true; } },
    model: (i: unknown) => { modelCalls.push(i); return (async function* () {})(); },
    github: () => ({ async exchangeCode() { return ""; }, async getUser() { return { id: 0, login: "" }; } }),
    now: () => T0,
    newId: () => DRAFT_ID,
    log: (l: string) => void lines.push(l),
  };
  if (o.approve) deps.approve = o.approve;
  return { handle: frontApp(deps), lines, modelCalls };
}

async function call(w: ReturnType<typeof world>, method: string, path: string, o: { body?: unknown; query?: Record<string, string>; session?: boolean; contentType?: string } = {}) {
  let head: any;
  let body = "";
  await w.handle(
    {
      rawPath: path, rawQueryString: new URLSearchParams(o.query ?? {}).toString(), queryStringParameters: o.query,
      cookies: o.session === false ? [] : [`${COOKIE_NAME}=${issueSession(KEY, OWNER, T0)}`],
      headers: o.body === undefined ? {} : { "content-type": o.contentType ?? "application/json" },
      body: o.body === undefined ? undefined : JSON.stringify(o.body), isBase64Encoded: false,
      requestContext: { http: { method, path } },
    },
    (h: any) => { head = h; return { write: (c: string) => void (body += c), end: () => {} }; },
  );
  return { status: head.statusCode as number, headers: head.headers as Record<string, string>, body };
}

test("the owner gets the draft's exact text, its hash, and the diff the page shows", async () => {
  const r = await call(world(), "GET", "/draft", { query: { id: DRAFT_ID } });
  assert.equal(r.status, 200);
  assert.match(r.headers["content-type"] ?? "", /^application\/json/);
  assert.equal(r.headers["cache-control"], "no-store");
  const d = JSON.parse(r.body);
  assert.deepEqual(d, { id: DRAFT_ID, path: "outcomes/t.md", content: CONTENT, sha256: SHA, diff: newFileDiff("outcomes/t.md", CONTENT) });
});

test("a draft is not shown without a session, nor when it is unknown, malformed or empty", async () => {
  const anon = world();
  assert.equal((await call(anon, "GET", "/draft", { query: { id: DRAFT_ID }, session: false })).status, 401);
  assert.equal(JSON.parse(anon.lines[0]!).reason, REASONS.noSession);
  assert.equal((await call(world(), "GET", "/draft", { query: { id: "3f2b8c1e-0000-4e2f-8b6a-1c2d3e4f5a6b" } })).status, 404);
  assert.equal((await call(world(), "GET", "/draft", { query: { id: "../x" } })).status, 400);
  const empty = world({ stored: { id: DRAFT_ID, conversation: [], updatedAt: T0.toISOString() } });
  assert.equal((await call(empty, "GET", "/draft", { query: { id: DRAFT_ID } })).status, 404);
});

test("approval sends pusher the session, the draft ID and the hash the owner saw, and returns pusher's answer", async () => {
  const seen: any[] = [];
  const w = world({ approve: async (r) => { seen.push(r); return { ok: true, pr: "https://github.com/tjgionet/minimum-viable-factory/pull/201" }; } });
  const r = await call(w, "POST", "/approve", { body: { draftId: DRAFT_ID, sha256: SHA } });
  assert.equal(r.status, 200);
  assert.deepEqual(JSON.parse(r.body), { ok: true, pr: "https://github.com/tjgionet/minimum-viable-factory/pull/201" });
  assert.equal(seen.length, 1);
  assert.deepEqual(Object.keys(seen[0]).sort(), ["draftId", "session", "sha256"]);
  assert.equal(seen[0].draftId, DRAFT_ID);
  assert.equal(seen[0].sha256, SHA);
  assert.equal(seen[0].session, issueSession(KEY, OWNER, T0), "pusher checks the owner's own session");
  assert.equal(w.modelCalls.length, 0, "no model in the approval path");
});

test("a refusal from pusher reaches the owner with its reason", async () => {
  const w = world({ approve: async () => ({ ok: false, reason: "changed_after_approval" }) });
  const r = await call(w, "POST", "/approve", { body: { draftId: DRAFT_ID, sha256: SHA } });
  assert.equal(r.status, 409);
  assert.deepEqual(JSON.parse(r.body), { ok: false, reason: "changed_after_approval" });
});

test("an approval without a session, or not as JSON, or malformed, never reaches pusher", async () => {
  let reached = 0;
  const approve = async () => { reached++; return { ok: true, pr: "x" }; };
  assert.equal((await call(world({ approve }), "POST", "/approve", { body: { draftId: DRAFT_ID, sha256: SHA }, session: false })).status, 401);
  assert.equal((await call(world({ approve }), "POST", "/approve", { body: { draftId: DRAFT_ID, sha256: SHA }, contentType: "text/plain" })).status, 415);
  for (const body of [{ draftId: DRAFT_ID }, { draftId: "../x", sha256: SHA }, { draftId: DRAFT_ID, sha256: "xyz" }, [], "s"]) {
    assert.equal((await call(world({ approve }), "POST", "/approve", { body })).status, 400, JSON.stringify(body));
  }
  assert.equal((await call(world({ approve }), "GET", "/approve")).status, 405);
  assert.equal(reached, 0);
});

test("without pusher configured, approval says so rather than pretending", async () => {
  assert.equal((await call(world(), "POST", "/approve", { body: { draftId: DRAFT_ID, sha256: SHA } })).status, 503);
});

test("the model still has only the draft tool: it cannot approve", () => {
  assert.deepEqual(CHAT_TOOLS.map((t: any) => t.toolSpec.name), ["write_draft"]);
});

test("the owner's page shows the draft as a diff with an Approve button that sends the hash it showed", async () => {
  const r = await call(world(), "GET", "/");
  assert.equal(r.status, 200);
  assert.ok(r.body.includes('"/draft?id="') || r.body.includes("/draft?id="), "the page reads the draft");
  assert.ok(r.body.includes("/approve"), "and approves through front");
  assert.match(r.body, /sha256/);
  assert.match(r.body, />Approve</);
});

// The stack and the deployed functions.
const FRONT = { ownerId: OWNER, clientId: "Iv1.x", repository: "tjgionet/minimum-viable-factory", chatModelId: MODEL };
const BASE = { region: "us-east-1", accountId: "123456789012", modelIds: [MODEL], frontReservedConcurrency: 2 };

test("with pusher configured, pusher's code is the bundle and its environment names only what it needs", () => {
  const t = factoryConsole({ ...BASE, front: FRONT, pusher: { appId: 6292632 } } as any);
  const p = t.Resources.PusherFunction!.Properties;
  assert.match(p.Code.ZipFile, /exports\.handler\s*=/);
  assert.doesNotMatch(p.Code.ZipFile, /^\s*(import|export)\s/m);
  const env = p.Environment.Variables;
  assert.deepEqual(Object.keys(env).sort(), ["DRAFTS_TABLE", "GITHUB_APP_ID", "OWNER_ID", "PRIVATE_KEY_ARN", "REPOSITORY", "SIGNING_KEY_ARN"]);
  assert.deepEqual(env.PRIVATE_KEY_ARN, { Ref: "GitHubAppPrivateKey" });
  assert.equal(env.GITHUB_APP_ID, "6292632");
  assert.equal(env.REPOSITORY, "tjgionet/minimum-viable-factory");
  assert.equal(p.FunctionUrlConfig, undefined);
  assert.equal(Object.values(t.Resources).filter((r) => r.Type === "AWS::Lambda::Url").length, 1, "pusher still has no URL");
});

test("without pusher configured, pusher keeps refusing everything; pusher needs front's config", () => {
  const t = factoryConsole({ ...BASE, front: FRONT } as any);
  assert.match(t.Resources.PusherFunction!.Properties.Code.ZipFile, /no_session/);
  assert.equal(t.Resources.PusherFunction!.Properties.Environment, undefined);
  assert.throws(() => factoryConsole({ ...BASE, pusher: { appId: 6292632 } } as any));
  assert.throws(() => factoryConsole({ ...BASE, front: FRONT, pusher: { appId: 0 } } as any));
});

function loadBundle(source: string, modules: Record<string, any>, env: Record<string, string>, awslambda?: unknown) {
  const module = { exports: {} as any };
  const lines: string[] = [];
  const required: string[] = [];
  vm.runInContext(source, vm.createContext({
    module, exports: module.exports, Buffer, URL, URLSearchParams, TextEncoder, TextDecoder, awslambda,
    require: (n: string) => { required.push(n); if (n.startsWith("node:")) return n === "node:crypto" ? nodeCrypto : undefined; if (n in modules) return modules[n]; throw new Error(`may not load ${n}`); },
    process: { env }, console: { log: (l: string) => void lines.push(String(l)), error() {} },
    fetch: async () => { throw new Error("no network in tests"); },
  }), { filename: "index.js" });
  return { handler: module.exports.handler, lines, required };
}

const cls = (n: string) => ({ [n]: class { input: any; constructor(i: any) { this.input = i; } } })[n]!;

test("the deployed pusher refuses a request with no session, logging no_session, before reading anything", async () => {
  const t = factoryConsole({ ...BASE, front: FRONT, pusher: { appId: 6292632 } } as any);
  const sent: string[] = [];
  const client = class { async send(c: any) { sent.push(c.constructor.name); return c.constructor.name === "GetSecretValueCommand" ? { SecretString: KEY } : {}; } };
  const p = loadBundle(t.Resources.PusherFunction!.Properties.Code.ZipFile, {
    "@aws-sdk/client-secrets-manager": { SecretsManagerClient: client, GetSecretValueCommand: cls("GetSecretValueCommand") },
    "@aws-sdk/client-dynamodb": { DynamoDBClient: client, GetItemCommand: cls("GetItemCommand") },
  }, { DRAFTS_TABLE: "d", PRIVATE_KEY_ARN: "arn:key", SIGNING_KEY_ARN: "arn:signing", OWNER_ID: String(OWNER), GITHUB_APP_ID: "6292632", REPOSITORY: "tjgionet/minimum-viable-factory" });
  const r = await p.handler({ draftId: DRAFT_ID, sha256: SHA });
  assert.equal(r.ok, false);
  assert.ok(!sent.includes("GetItemCommand"), "the draft is not read");
  const refusals = p.lines.map((l) => JSON.parse(l)).filter((e) => e.outcome === "refused");
  assert.deepEqual(refusals.map((e) => [e.fn, e.reason]), [["pusher", REASONS.noSession]]);
  for (const n of p.required) assert.ok(n.startsWith("node:") || n.startsWith("@aws-sdk/"), n);
  assert.ok(!p.required.includes("@aws-sdk/client-bedrock-runtime"), "pusher runs no model");
});

test("the deployed front approves by invoking pusher, and only for the owner's valid request", async () => {
  const t = factoryConsole({ ...BASE, front: FRONT, pusher: { appId: 6292632 } } as any);
  const invoked: any[] = [];
  const client = class {
    async send(c: any) {
      const n = c.constructor.name;
      if (n === "GetSecretValueCommand") return { SecretString: c.input.SecretId === "arn:signing" ? KEY : "c".repeat(32) };
      if (n === "InvokeCommand") { invoked.push(c.input); return { StatusCode: 200, Payload: new TextEncoder().encode(JSON.stringify({ ok: true, pr: "https://github.com/x/y/pull/1" })) }; }
      return {};
    }
  };
  const out = { prelude: undefined as any, body: "" };
  const awslambda = { streamifyResponse: (fn: any) => fn, HttpResponseStream: { from(_s: unknown, prelude: any) { out.prelude = prelude; return { write: (c: any) => void (out.body += String(c)), end() {} }; } } };
  const f = loadBundle(t.Resources.FrontFunction!.Properties.Code.ZipFile, {
    "@aws-sdk/client-secrets-manager": { SecretsManagerClient: client, GetSecretValueCommand: cls("GetSecretValueCommand") },
    "@aws-sdk/client-dynamodb": { DynamoDBClient: client, GetItemCommand: cls("GetItemCommand"), PutItemCommand: cls("PutItemCommand"), UpdateItemCommand: cls("UpdateItemCommand") },
    "@aws-sdk/client-bedrock-runtime": { BedrockRuntimeClient: client, ConverseStreamCommand: cls("ConverseStreamCommand") },
    "@aws-sdk/client-lambda": { LambdaClient: client, InvokeCommand: cls("InvokeCommand") },
  }, { DRAFTS_TABLE: "d", SIGNING_KEY_ARN: "arn:signing", CLIENT_SECRET_ARN: "arn:client", OWNER_ID: String(OWNER), GITHUB_CLIENT_ID: "Iv1.x", REPOSITORY: "tjgionet/minimum-viable-factory", MODEL_ID: MODEL, PUSHER_FUNCTION: "pusher-fn" }, awslambda);
  const session = issueSession(KEY, OWNER, new Date());
  await f.handler({
    rawPath: "/approve", cookies: [`${COOKIE_NAME}=${session}`], headers: { "content-type": "application/json" },
    body: JSON.stringify({ draftId: DRAFT_ID, sha256: SHA }), isBase64Encoded: false, requestContext: { http: { method: "POST", path: "/approve" } },
  }, {}, {});
  assert.equal(out.prelude?.statusCode, 200);
  assert.deepEqual(JSON.parse(out.body), { ok: true, pr: "https://github.com/x/y/pull/1" });
  assert.equal(invoked.length, 1);
  assert.equal(invoked[0].FunctionName, "pusher-fn");
  assert.equal(invoked[0].InvocationType ?? "RequestResponse", "RequestResponse");
  assert.deepEqual(JSON.parse(new TextDecoder().decode(invoked[0].Payload)), { session, draftId: DRAFT_ID, sha256: SHA });
});
