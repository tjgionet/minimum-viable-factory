// J-702: front runs the real console code once deployed (PRD-007, ADR-0021, ADR-0011).
// The stack carries front's code inline as one CommonJS file, made from src/console by stripping the TypeScript
// types and joining the modules. No bundler and no package: the AWS SDK it uses is the one the Lambda runtime
// provides, and front streams its responses with the runtime's awslambda.streamifyResponse.
// These tests load the bundle the stack would deploy, with a fake runtime and a fake SDK. No AWS calls.
// Locked once merged: an implementation pull request may not change it (ADR-0005).
//
// The implementation:
//   infra/bundle.ts           bundle(entry, footer) -> string: entry and the modules it imports, as one CommonJS
//                             file that runs footer last. Throws on import or export syntax it does not handle.
//   src/console/lambda-front.ts
//                             makeHandler({ awslambda, require, env, fetch, log }) -> the Lambda handler for front
//   infra/stacks/factory-console.ts
//                             ConsoleConfig.front?: { ownerId, clientId, repository, chatModelId }. With it, front's
//                             code is the bundle and its environment names them; without it, front keeps refusing.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import vm from "node:vm";
import * as nodeCrypto from "node:crypto";
import { bundle } from "../../infra/bundle.ts";
import { factoryConsole, type ConsoleConfig } from "../../infra/stacks/factory-console.ts";
import { issueSession, COOKIE_NAME } from "../../src/console/session.ts";

const MODEL = "arn:aws:bedrock:us-east-1:123456789012:inference-profile/us.anthropic.claude-sonnet-4-6";
const BASE: ConsoleConfig = { region: "us-east-1", accountId: "123456789012", modelIds: [MODEL], frontReservedConcurrency: 2 };
const FRONT = { ownerId: 14298783, clientId: "Iv1.fixtureclient", repository: "tjgionet/minimum-viable-factory", chatModelId: MODEL };
const KEY = "k".repeat(16) + "0123456789abcdefghijklmnopqrstuv";

const withFront = () => factoryConsole({ ...BASE, front: FRONT });
const code = (t: ReturnType<typeof factoryConsole>) => t.Resources.FrontFunction!.Properties.Code.ZipFile as string;

// A fake of the parts of the AWS SDK front uses: commands are classes holding their input, and send dispatches by
// the command's class name.
function fakeSdk() {
  const sent: { client: string; command: string; input: any }[] = [];
  const items = new Map<string, any>();
  const command = (name: string) => ({ [name]: class { input: any; constructor(input: any) { this.input = input; } } })[name]!;
  const client = (clientName: string, answer: (command: string, input: any) => any) =>
    class {
      constructor(_: unknown) {}
      async send(cmd: any) {
        const name = cmd.constructor.name;
        sent.push({ client: clientName, command: name, input: cmd.input });
        return answer(name, cmd.input);
      }
    };
  const modules: Record<string, any> = {
    "@aws-sdk/client-secrets-manager": {
      SecretsManagerClient: client("secrets", (_c, input) => ({
        SecretString: input.SecretId === "arn:signing" ? KEY : input.SecretId === "arn:client" ? "fixture-client-secret-0123456789" : undefined,
      })),
      GetSecretValueCommand: command("GetSecretValueCommand"),
    },
    "@aws-sdk/client-dynamodb": {
      DynamoDBClient: client("dynamodb", (c, input) => {
        if (c === "GetItemCommand") return { Item: items.get(input.Key.id.S) };
        if (c === "PutItemCommand") {
          if (input.ConditionExpression && items.has(input.Item.id.S)) {
            const e = new Error("conditional"); e.name = "ConditionalCheckFailedException"; throw e;
          }
          items.set(input.Item.id.S, input.Item);
          return {};
        }
        // front's spend meter (J-707) updates a per-day count; J-707's own tests check it.
        if (c === "UpdateItemCommand") return {};
        throw new Error(`unexpected ${c}`);
      }),
      GetItemCommand: command("GetItemCommand"),
      PutItemCommand: command("PutItemCommand"),
      UpdateItemCommand: command("UpdateItemCommand"),
    },
    "@aws-sdk/client-bedrock-runtime": {
      BedrockRuntimeClient: client("bedrock", () => ({
        stream: (async function* () {
          yield { contentBlockDelta: { contentBlockIndex: 0, delta: { text: "Hi " } } };
          yield { contentBlockDelta: { contentBlockIndex: 0, delta: { text: "there." } } };
          yield { messageStop: { stopReason: "end_turn" } };
        })(),
      })),
      ConverseStreamCommand: command("ConverseStreamCommand"),
    },
  };
  return { sent, items, modules };
}

// A fake of the Lambda runtime's streaming API.
function fakeRuntime() {
  const awslambda = {
    streamifyResponse: (fn: any) => fn,
    HttpResponseStream: {
      from(stream: any, prelude: any) {
        stream.prelude = prelude;
        return stream;
      },
    },
  };
  const stream = () => {
    const s: any = { chunks: [] as string[], ended: false, prelude: undefined };
    s.write = (c: any) => void s.chunks.push(String(c));
    s.end = () => void (s.ended = true);
    return s;
  };
  return { awslambda, stream };
}

const ENV = {
  DRAFTS_TABLE: "drafts-table",
  SIGNING_KEY_ARN: "arn:signing",
  CLIENT_SECRET_ARN: "arn:client",
  OWNER_ID: "14298783",
  GITHUB_CLIENT_ID: "Iv1.fixtureclient",
  REPOSITORY: "tjgionet/minimum-viable-factory",
  MODEL_ID: MODEL,
};

// Loads the deployed code the way Lambda does: a CommonJS module named index.js, whose handler export is called.
function load(source: string, sdk: ReturnType<typeof fakeSdk>, env: Record<string, string> = ENV) {
  const rt = fakeRuntime();
  const required: string[] = [];
  const lines: string[] = [];
  const fetched: { url: string; body: string }[] = [];
  const req = (name: string) => {
    required.push(name);
    if (name in sdk.modules) return sdk.modules[name];
    if (name === "node:crypto" || name === "crypto") return nodeCrypto;
    throw new Error(`front may not load ${name}`);
  };
  const module = { exports: {} as any };
  const context = vm.createContext({
    module, exports: module.exports, require: req, awslambda: rt.awslambda, process: { env },
    console: { log: (l: string) => void lines.push(String(l)), error: (l: string) => void lines.push(String(l)) },
    Buffer, URL, URLSearchParams, TextEncoder, TextDecoder, setTimeout,
    fetch: async (url: string, init: any = {}) => {
      fetched.push({ url: String(url), body: String(init.body ?? "") });
      throw new Error("no network in tests");
    },
  });
  vm.runInContext(source, context, { filename: "index.js" });
  return { handler: module.exports.handler, required, lines, fetched, rt };
}

const urlEvent = (method: string, path: string, o: { cookies?: string[]; body?: string } = {}) => ({
  version: "2.0", rawPath: path, rawQueryString: "", cookies: o.cookies,
  headers: o.body ? { "content-type": "application/json" } : {}, body: o.body, isBase64Encoded: false,
  requestContext: { http: { method, path } },
});

test("with front configured, front's code is the bundle of the console, made the same way every time", () => {
  const a = code(withFront());
  assert.equal(a, code(withFront()), "deterministic");
  assert.ok(a.length < 4 * 1024 * 1024, "fits CloudFormation's inline code limit");
  assert.doesNotMatch(a, /^\s*(import|export)\s/m, "plain CommonJS: no module syntax is left");
  assert.match(a, /exports\.handler\s*=/);
  const p = withFront().Resources.FrontFunction!.Properties;
  assert.equal(p.Handler, "index.handler");
  assert.equal(p.Runtime, "nodejs24.x");
});

test("without front configured, front keeps refusing every request, as J-700 deployed it", () => {
  assert.match(code(factoryConsole(BASE)), /no_session/);
  assert.doesNotMatch(code(factoryConsole(BASE)), /streamifyResponse/);
});

test("front's environment names the owner, the app, the repository and the pinned chat model", () => {
  const v = withFront().Resources.FrontFunction!.Properties.Environment.Variables;
  assert.equal(v.OWNER_ID, "14298783");
  assert.equal(v.GITHUB_CLIENT_ID, "Iv1.fixtureclient");
  assert.equal(v.REPOSITORY, "tjgionet/minimum-viable-factory");
  assert.equal(v.MODEL_ID, MODEL);
});

test("front's config is refused unless the chat model is one the role allows, and the IDs are well formed", () => {
  const bad: Partial<typeof FRONT>[] = [
    { chatModelId: "arn:aws:bedrock:us-east-1:123456789012:inference-profile/us.anthropic.claude-opus-5-5" },
    { ownerId: 0 },
    { ownerId: 1.5 },
    { clientId: "" },
    { clientId: "Iv1.x\"y" },
    { repository: "not-a-repo" },
  ];
  for (const b of bad) assert.throws(() => factoryConsole({ ...BASE, front: { ...FRONT, ...b } as any }), JSON.stringify(b));
});

test("the deployed front refuses the page without a session with no_session, through the runtime's stream", async () => {
  const sdk = fakeSdk();
  const f = load(code(withFront()), sdk);
  const s = f.rt.stream();
  await f.handler(urlEvent("GET", "/"), s, {});
  assert.equal(s.prelude.statusCode, 401);
  assert.ok(s.ended);
  const refusals = f.lines.map((l) => { try { return JSON.parse(l); } catch { return {}; } }).filter((e) => e.outcome === "refused");
  assert.deepEqual(refusals.map((e) => [e.fn, e.reason]), [["front", "no_session"]]);
  for (const n of f.required) assert.ok(n.startsWith("@aws-sdk/") || n.startsWith("node:"), `front may load only the runtime's SDK or Node's modules, not ${n}`);
});

test("the deployed front streams the owner's chat from Bedrock and saves the draft in the drafts table", async () => {
  const sdk = fakeSdk();
  const f = load(code(withFront()), sdk);
  const s = f.rt.stream();
  const cookie = `${COOKIE_NAME}=${issueSession(KEY, 14298783, new Date())}`;
  await f.handler(urlEvent("POST", "/chat", { cookies: [cookie], body: JSON.stringify({ text: "I want a todo app" }) }), s, {});
  assert.equal(s.prelude.statusCode, 200);
  assert.equal(s.chunks.join(""), "Hi there.");
  assert.ok(s.ended);
  const converse = sdk.sent.filter((x) => x.command === "ConverseStreamCommand");
  assert.equal(converse.length, 1);
  assert.equal(converse[0]!.input.modelId, MODEL);
  const puts = sdk.sent.filter((x) => x.command === "PutItemCommand");
  assert.ok(puts.length >= 1);
  for (const p of puts) assert.equal(p.input.TableName, "drafts-table");
  const secretIds = sdk.sent.filter((x) => x.command === "GetSecretValueCommand").map((x) => x.input.SecretId);
  assert.ok(secretIds.every((id) => id === "arn:signing" || id === "arn:client"), "front reads only its own two secrets");
});

test("the sign-in state is used once, through a conditional write to the drafts table", async () => {
  const sdk = fakeSdk();
  const f = load(code(withFront()), sdk);
  const start = f.rt.stream();
  await f.handler(urlEvent("GET", "/signin"), start, {});
  const state = new URL(start.prelude.headers.location ?? start.prelude.headers.Location).searchParams.get("state")!;
  const back = () => ({ ...urlEvent("GET", "/callback", { cookies: [`factory_signin_state=${state}`] }), rawQueryString: `code=c&state=${encodeURIComponent(state)}`, queryStringParameters: { code: "c", state } });
  assert.ok(
    (start.prelude.cookies ?? []).some((c: string) => c.startsWith(`factory_signin_state=${state};`)),
    "the state cookie reaches the browser",
  );
  const first = f.rt.stream();
  await f.handler(back(), first, {});
  // The code is exchanged at GitHub with the app's client secret, read from front's own secret.
  assert.equal(f.fetched.length, 1);
  assert.equal(f.fetched[0]!.url, "https://github.com/login/oauth/access_token");
  assert.ok(f.fetched[0]!.body.includes("fixture-client-secret-0123456789"));
  const conditional = sdk.sent.filter((x) => x.command === "PutItemCommand" && x.input.ConditionExpression);
  assert.equal(conditional.length, 1, "the state is recorded with a conditional write");
  assert.equal(conditional[0]!.input.TableName, "drafts-table");
  const reasons = () => f.lines.map((l) => { try { return JSON.parse(l).reason; } catch { return undefined; } }).filter(Boolean);
  // GitHub is out of reach in this test, so the first use gets as far as the code exchange and fails there.
  assert.deepEqual(reasons(), ["sign_in_failed"]);
  const replay = f.rt.stream();
  await f.handler(back(), replay, {});
  assert.equal(replay.prelude.statusCode, 401, "the same state is refused the second time");
  assert.deepEqual(reasons(), ["sign_in_failed", "bad_state"], "refused as a used state, before GitHub");
});

test("the bundler refuses module syntax it does not handle, rather than guessing", () => {
  const dir = mkdtempSync(join(tmpdir(), "bundle-"));
  for (const [name, text] of [
    ["default.ts", 'import x from "./other.ts";\nexport const a = x;\n'],
    ["dynamic.ts", 'export const a = await import("./other.ts");\n'],
    ["reexport.ts", 'export * from "./other.ts";\n'],
    ["package.ts", 'import { a } from "left-pad";\nexport const b = a;\n'],
  ] as const) {
    writeFileSync(join(dir, name), text);
    writeFileSync(join(dir, "other.ts"), "export const o = 1;\n");
    assert.throws(() => bundle(join(dir, name), "exports.x = 1;"), name);
  }
});
