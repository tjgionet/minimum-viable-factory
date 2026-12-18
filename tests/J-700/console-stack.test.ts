// J-700: The console stack exists, with each function holding only what it needs (PRD-007, ADR-0021, ADR-0015, ADR-0012).
// Tests run against the synthesized CloudFormation template. No AWS or GitHub calls.
// These tests are locked once merged: an implementation pull request may not change them (ADR-0005).
//
// The implementation is infra/stacks/factory-console.ts, exporting factoryConsole(config) -> Template, with these logical IDs:
//   FrontFunction, PusherFunction (AWS::Lambda::Function)   FrontRole, PusherRole (AWS::IAM::Role)
//   FrontUrl (AWS::Lambda::Url)                              DraftsTable (AWS::DynamoDB::Table)
//   FrontLogGroup, PusherLogGroup (AWS::Logs::LogGroup)
//   GitHubAppPrivateKey, GitHubAppClientSecret, SessionSigningKey (AWS::SecretsManager::Secret)
// A policy statement names a resource of this stack by Ref, Fn::GetAtt or Fn::Sub ("${X}" or "${X.Arn}").
//
// Not covered here: the verify run after the owner deploys, and each function refusing a request with no session
// (reason code no_session) are the integration checks for this job. That front invokes pusher only from its approval
// handler is code, tested with J-703.
import { test } from "node:test";
import assert from "node:assert/strict";
import { factoryConsole, type ConsoleConfig, type Template } from "../../infra/stacks/factory-console.ts";

const MODELS = [
  "arn:aws:bedrock:us-east-1:111122223333:inference-profile/us.anthropic.claude-sonnet-4-6",
  "arn:aws:bedrock:us-east-1::foundation-model/anthropic.claude-sonnet-4-6",
];

const CONFIG: ConsoleConfig = {
  region: "us-east-1",
  accountId: "111122223333",
  modelIds: MODELS,
  frontReservedConcurrency: 2,
};

const template: Template = factoryConsole(CONFIG);
const R = template.Resources;

const asList = (v: unknown): any[] => (v === undefined ? [] : Array.isArray(v) ? v : [v]);

function ofType(type: string): Array<[string, any]> {
  return Object.entries(R).filter(([, r]) => r.Type === type);
}

function resource(id: string, type: string): any {
  const r = R[id];
  assert.ok(r, `the stack has a resource ${id}`);
  assert.equal(r.Type, type, `${id} is a ${type}`);
  return r;
}

// The logical IDs of this stack that a value refers to, through Ref, Fn::GetAtt or Fn::Sub.
function refs(v: unknown, out: Set<string> = new Set()): Set<string> {
  if (Array.isArray(v)) for (const x of v) refs(x, out);
  else if (v && typeof v === "object") {
    for (const [k, x] of Object.entries(v)) {
      if (k === "Ref" && typeof x === "string" && x in R) out.add(x);
      else if (k === "Fn::GetAtt") {
        const id = Array.isArray(x) ? x[0] : String(x).split(".")[0];
        if (typeof id === "string" && id in R) out.add(id);
      } else if (k === "Fn::Sub") {
        const s = Array.isArray(x) ? x[0] : x;
        for (const m of String(s).matchAll(/\$\{([A-Za-z0-9]+)(?:\.[A-Za-z]+)?\}/g)) if (m[1]! in R) out.add(m[1]!);
        if (Array.isArray(x)) refs(x[1], out);
      } else refs(x, out);
    }
  }
  return out;
}

// A statement's resource, as this stack's logical ID or as the literal ARN.
function target(res: unknown): string {
  if (typeof res === "string") return res;
  const ids = [...refs(res)];
  assert.equal(ids.length, 1, `a resource names exactly one thing: ${JSON.stringify(res)}`);
  return ids[0]!;
}

function statements(role: any): any[] {
  return asList(role.Properties.Policies).flatMap((p: any) => asList(p.PolicyDocument.Statement));
}

// Every (action, target) pair a role is allowed, sorted. Statement grouping does not matter.
function grants(roleId: string): string[] {
  const role = resource(roleId, "AWS::IAM::Role");
  const pairs = new Set<string>();
  for (const s of statements(role)) {
    assert.equal(s.Effect, "Allow", `${roleId} holds only Allow statements; a role is limited by what it is given`);
    assert.equal(s.Condition, undefined, `${roleId} uses no conditions, so its row is the whole story`);
    for (const a of asList(s.Action)) for (const r of asList(s.Resource)) pairs.add(`${a} ${target(r)}`);
  }
  return [...pairs].sort();
}

const logWrite = (group: string) => [`logs:CreateLogStream ${group}`, `logs:PutLogEvents ${group}`];

// ADR-0021: each function's row, and nothing more.
const FRONT_ROW = [
  ...MODELS.flatMap((m) => [`bedrock:InvokeModel ${m}`, `bedrock:InvokeModelWithResponseStream ${m}`]),
  "dynamodb:GetItem DraftsTable",
  "dynamodb:PutItem DraftsTable",
  "dynamodb:Query DraftsTable",
  "dynamodb:UpdateItem DraftsTable",
  "lambda:InvokeFunction PusherFunction",
  "secretsmanager:GetSecretValue GitHubAppClientSecret",
  "secretsmanager:GetSecretValue SessionSigningKey",
  ...logWrite("FrontLogGroup"),
].sort();

const PUSHER_ROW = [
  "dynamodb:GetItem DraftsTable",
  "secretsmanager:GetSecretValue GitHubAppPrivateKey",
  "secretsmanager:GetSecretValue SessionSigningKey",
  ...logWrite("PusherLogGroup"),
].sort();

test("the stack has two functions, each with its own role that only Lambda can assume", () => {
  assert.deepEqual(ofType("AWS::Lambda::Function").map(([id]) => id).sort(), ["FrontFunction", "PusherFunction"]);
  assert.deepEqual(ofType("AWS::IAM::Role").map(([id]) => id).sort(), ["FrontRole", "PusherRole"]);
  assert.deepEqual([...refs(resource("FrontFunction", "AWS::Lambda::Function").Properties.Role)], ["FrontRole"]);
  assert.deepEqual([...refs(resource("PusherFunction", "AWS::Lambda::Function").Properties.Role)], ["PusherRole"]);
  for (const id of ["FrontRole", "PusherRole"]) {
    const trust = asList(resource(id, "AWS::IAM::Role").Properties.AssumeRolePolicyDocument.Statement);
    assert.equal(trust.length, 1, `${id} has one trust statement`);
    assert.deepEqual(trust[0].Principal, { Service: "lambda.amazonaws.com" });
    assert.equal(trust[0].Action, "sts:AssumeRole");
    assert.equal(trust[0].Condition, undefined);
  }
});

test("front's role allows exactly its row: the pinned models, the drafts, its two secrets, invoking pusher, its own logs", () => {
  assert.deepEqual(grants("FrontRole"), FRONT_ROW);
});

test("pusher's role allows exactly its row: reading drafts, the GitHub App key, the signing key, its own logs", () => {
  assert.deepEqual(grants("PusherRole"), PUSHER_ROW);
});

test("neither role has managed policies, a permissions boundary to widen, wildcard actions, or a wildcard resource", () => {
  for (const id of ["FrontRole", "PusherRole"]) {
    const p = resource(id, "AWS::IAM::Role").Properties;
    assert.equal(p.ManagedPolicyArns, undefined, `${id} has no managed policies (they would grant more than its row)`);
    for (const s of statements({ Properties: p })) {
      for (const a of asList(s.Action)) assert.ok(a !== "*" && !a.endsWith(":*") && !a.includes("*"), `${id}: wildcard action ${a}`);
      for (const r of asList(s.Resource)) assert.ok(typeof r !== "string" || !r.includes("*"), `${id}: wildcard resource ${r}`);
    }
  }
  assert.equal(ofType("AWS::IAM::Policy").length, 0, "no separate policy attaches more to a role");
  assert.equal(ofType("AWS::IAM::ManagedPolicy").length, 0);
  assert.equal(ofType("AWS::IAM::User").length, 0);
  assert.equal(ofType("AWS::IAM::AccessKey").length, 0);
});

test("front cannot read the GitHub App's private key, and so cannot write to GitHub", () => {
  assert.ok(!grants("FrontRole").some((g) => g.endsWith(" GitHubAppPrivateKey")));
  const env = JSON.stringify(resource("FrontFunction", "AWS::Lambda::Function").Properties.Environment ?? {});
  assert.ok(!refs(JSON.parse(env)).has("GitHubAppPrivateKey"), "front's environment does not name the private key");
});

test("pusher cannot call Bedrock and has no function URL", () => {
  assert.ok(!grants("PusherRole").some((g) => g.startsWith("bedrock:")));
  for (const [id, u] of ofType("AWS::Lambda::Url")) {
    assert.ok(!refs(u.Properties.TargetFunctionArn).has("PusherFunction"), `${id} does not expose pusher`);
  }
  for (const [id, p] of ofType("AWS::Lambda::Permission")) {
    assert.ok(!refs(p.Properties.FunctionName).has("PusherFunction"), `${id}: nothing outside the stack may invoke pusher`);
  }
});

test("front has the one function URL, and browsers may call it only from its own address", () => {
  const urls = ofType("AWS::Lambda::Url");
  assert.deepEqual(urls.map(([id]) => id), ["FrontUrl"]);
  const u = urls[0]![1].Properties;
  assert.deepEqual([...refs(u.TargetFunctionArn)], ["FrontFunction"]);
  // The page and its calls share the URL's own origin. A function URL cannot name its own address in its CORS rule,
  // so no CORS rule is set: browsers then allow only same-origin requests, which is exactly the front address.
  const origins = asList(u.Cors?.AllowOrigins);
  assert.deepEqual(origins, [], "no other origin is allowed, and never *");
  assert.equal(u.Cors?.AllowCredentials ?? false, false);
});

test("front has reserved concurrency set from the config", () => {
  const p = resource("FrontFunction", "AWS::Lambda::Function").Properties;
  assert.equal(p.ReservedConcurrentExecutions, 2);
  const other = factoryConsole({ ...CONFIG, frontReservedConcurrency: 5 });
  assert.equal(other.Resources["FrontFunction"]!.Properties.ReservedConcurrentExecutions, 5);
});

test("each function has its own log group in the stack, with retention, and writes only to it", () => {
  const groups = ofType("AWS::Logs::LogGroup").map(([id]) => id).sort();
  assert.deepEqual(groups, ["FrontLogGroup", "PusherLogGroup"]);
  for (const [fn, group, role] of [["FrontFunction", "FrontLogGroup", "FrontRole"], ["PusherFunction", "PusherLogGroup", "PusherRole"]] as const) {
    const g = resource(group, "AWS::Logs::LogGroup").Properties;
    assert.ok(Number(g.RetentionInDays) > 0, `${group} has a retention period`);
    const f = resource(fn, "AWS::Lambda::Function").Properties;
    assert.deepEqual([...refs(f.LoggingConfig?.LogGroup)], [group], `${fn} logs to ${group}`);
    const logs = grants(role).filter((x) => x.startsWith("logs:"));
    assert.deepEqual(logs, logWrite(group).sort(), `${role} writes only to ${group}`);
  }
});

test("three secrets: the GitHub App's private key and client secret, which the owner fills in, and a signing key the stack generates", () => {
  const secrets = ofType("AWS::SecretsManager::Secret").map(([id]) => id).sort();
  assert.deepEqual(secrets, ["GitHubAppClientSecret", "GitHubAppPrivateKey", "SessionSigningKey"]);
  for (const id of secrets) {
    assert.equal(R[id]!.Properties.SecretString, undefined, `${id}: no secret value is written in the template`);
  }
  const gen = R["SessionSigningKey"]!.Properties.GenerateSecretString;
  assert.ok(gen, "the stack generates the signing key, so no person sees it");
  assert.ok(Number(gen.PasswordLength) >= 32, "the signing key is at least 32 characters");
  for (const id of ["GitHubAppClientSecret", "GitHubAppPrivateKey"]) {
    assert.equal(R[id]!.Properties.GenerateSecretString, undefined, `${id} is put in by setup:github-app, not generated`);
  }
});

test("the drafts table exists", () => {
  assert.deepEqual(ofType("AWS::DynamoDB::Table").map(([id]) => id), ["DraftsTable"]);
});

test("the template is deterministic and plain JSON", () => {
  assert.equal(JSON.stringify(factoryConsole(CONFIG)), JSON.stringify(template));
  assert.deepEqual(JSON.parse(JSON.stringify(template)), template);
});

test("invalid config is refused before anything is generated", () => {
  const bad = (change: Partial<ConsoleConfig>) => () => factoryConsole({ ...CONFIG, ...change });
  assert.throws(bad({ accountId: "1234" }), /accountId/);
  assert.throws(bad({ region: "Virginia" }), /region/);
  assert.throws(bad({ modelIds: [] }), /modelIds/);
  assert.throws(bad({ modelIds: ["arn:aws:bedrock:*"] }), /modelIds|wildcard/);
  assert.throws(bad({ frontReservedConcurrency: 0 }), /frontReservedConcurrency/);
  assert.throws(bad({ frontReservedConcurrency: 1.5 }), /frontReservedConcurrency/);
});
