// J-702: every response front sends reaches the browser with its status and headers, including those with no body.
// Found on the first real deploy: Lambda's response stream sends the status and headers only with the first piece
// of body, so a redirect with an empty body (/signin, /callback) arrived as an empty 200 and sign-in could not start.
// This test's runtime behaves the same way: nothing reaches the client until something non-empty is written.
// Locked once merged: an implementation pull request may not change it (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import * as nodeCrypto from "node:crypto";
import { factoryConsole } from "../../infra/stacks/factory-console.ts";

const MODEL = "arn:aws:bedrock:us-east-1:123456789012:inference-profile/us.anthropic.claude-sonnet-4-6";
const KEY = "k".repeat(16) + "0123456789abcdefghijklmnopqrstuv";
const source = factoryConsole({
  region: "us-east-1", accountId: "123456789012", modelIds: [MODEL], frontReservedConcurrency: 2,
  front: { ownerId: 14298783, clientId: "Iv1.fixtureclient", repository: "tjgionet/minimum-viable-factory", chatModelId: MODEL },
}).Resources.FrontFunction!.Properties.Code.ZipFile as string;

// What the client receives: the prelude only once a non-empty chunk is written, as Lambda does.
function lambdaLikeStream() {
  const client = { prelude: undefined as any, body: "", ended: false };
  const raw = { prelude: undefined as any };
  const awslambda = {
    streamifyResponse: (fn: any) => fn,
    HttpResponseStream: {
      from(_s: unknown, prelude: unknown) {
        raw.prelude = prelude;
        return {
          write(chunk: unknown) {
            const text = String(chunk);
            if (text.length === 0) return;
            if (client.prelude === undefined) client.prelude = raw.prelude;
            client.body += text;
          },
          end() { client.ended = true; },
        };
      },
    },
  };
  return { client, awslambda };
}

function load(awslambda: unknown) {
  const sdkClient = class { async send(cmd: any) { return cmd.constructor.name === "GetSecretValueCommand" ? { SecretString: cmd.input.SecretId === "arn:signing" ? KEY : "client-secret-0123456789" } : {}; } };
  const command = class { input: any; constructor(i: any) { this.input = i; } };
  const named = (n: string) => ({ [n]: class extends command {} })[n]!;
  const modules: Record<string, any> = {
    "@aws-sdk/client-secrets-manager": { SecretsManagerClient: sdkClient, GetSecretValueCommand: named("GetSecretValueCommand") },
    "@aws-sdk/client-dynamodb": { DynamoDBClient: sdkClient, GetItemCommand: named("GetItemCommand"), PutItemCommand: named("PutItemCommand") },
    "@aws-sdk/client-bedrock-runtime": { BedrockRuntimeClient: sdkClient, ConverseStreamCommand: named("ConverseStreamCommand") },
  };
  const module = { exports: {} as any };
  vm.runInContext(source, vm.createContext({
    module, exports: module.exports, awslambda, Buffer, URL, URLSearchParams,
    require: (n: string) => (n === "node:crypto" ? nodeCrypto : modules[n]),
    process: { env: { DRAFTS_TABLE: "t", SIGNING_KEY_ARN: "arn:signing", CLIENT_SECRET_ARN: "arn:client", OWNER_ID: "14298783", GITHUB_CLIENT_ID: "Iv1.fixtureclient", REPOSITORY: "tjgionet/minimum-viable-factory", MODEL_ID: MODEL } },
    console: { log() {}, error() {} }, fetch: async () => { throw new Error("no network"); },
  }), { filename: "index.js" });
  return module.exports.handler;
}

const event = (path: string) => ({ version: "2.0", rawPath: path, rawQueryString: "", headers: {}, isBase64Encoded: false, requestContext: { http: { method: "GET", path } } });

test("the sign-in redirect reaches the browser as a redirect to GitHub, with its state cookie", async () => {
  const s = lambdaLikeStream();
  await load(s.awslambda)(event("/signin"), {}, {});
  assert.ok(s.client.prelude, "the status and headers were sent");
  assert.equal(s.client.prelude.statusCode, 302);
  const location = s.client.prelude.headers.location ?? s.client.prelude.headers.Location;
  assert.match(location, /^https:\/\/github\.com\/login\/oauth\/authorize\?/);
  assert.ok((s.client.prelude.cookies ?? []).some((c: string) => c.startsWith("factory_signin_state=")));
  assert.ok(s.client.ended);
});

test("a refused callback reaches the browser as a refusal, not an empty 200", async () => {
  const s = lambdaLikeStream();
  await load(s.awslambda)(event("/callback"), {}, {});
  assert.equal(s.client.prelude?.statusCode, 401);
});
