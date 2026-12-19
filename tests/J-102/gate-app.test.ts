// J-102: the gate GitHub App, through which the gate writes a product's jobs into its product repository (PRD-001,
// ADR-0022 point 6, ADR-0012, H3). This is its setup and its AWS home, not the writer itself.
//   - setup:gate-app creates the app with GitHub's manifest flow (as setup:github-app does for the console, J-700),
//     with exactly the gate's permissions: contents and pull requests to write, checks to read, and nothing else.
//     It writes only the app's private key, straight into Secrets Manager; the client secret is never kept.
//   - The FactoryGate stack holds that key. Only the gate's role reads it, and only a gate job on main in the
//     factory-gate environment can assume that role, through GitHub OIDC. Nothing secret is kept in GitHub.
//   - The factory-gate environment is limited to main.
// No network or AWS calls: fetch and the secret writer are injected.
// Locked once merged: an implementation pull request may not change it (ADR-0005).
//
// The implementation is infra/setup/gate-app.ts and infra/stacks/factory-gate.ts. They export:
//   infra/setup/gate-app.ts
//     GATE_APP_PERMISSIONS                                  frozen { contents, pull_requests, checks, metadata }
//     gateAppManifest({ name, homepage, redirectUrl }) -> the GitHub App manifest (the Manifest type of J-700)
//     convertGateApp({ code, state, expectedState, fetch, putSecret }) -> Promise<{ id, slug, htmlUrl }>
//     gateEnvironmentRequests(repository) -> [{ method, path, body }]: the GitHub calls that make factory-gate
//   infra/stacks/factory-gate.ts
//     GATE_SECRET_ID, GATE_ROLE_NAME, GATE_ENVIRONMENT
//     gateSubject(agentsSubject) -> the factory-gate subject for the same repository
//     factoryGate({ region, accountId, subject }) -> the CloudFormation template
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  GATE_APP_PERMISSIONS, gateAppManifest, convertGateApp, gateEnvironmentRequests,
} from "../../infra/setup/gate-app.ts";
import {
  GATE_SECRET_ID, GATE_ROLE_NAME, GATE_ENVIRONMENT, gateSubject, factoryGate,
} from "../../infra/stacks/factory-gate.ts";
import { SECRET_IDS as CONSOLE_SECRET_IDS } from "../../infra/setup/github-app.ts";

const REDIRECT = "http://127.0.0.1:41234/created";
const HOMEPAGE = "https://github.com/tjgionet/minimum-viable-factory";
// A made-up key, built from pieces so that no file holds anything shaped like a real private key.
const KEY_LABEL = ["RSA", "PRIVATE", "KEY"].join(" ");
const PEM = `-----BEGIN ${KEY_LABEL}-----\nfixtureGATEmaterial0123456789\n-----END ${KEY_LABEL}-----\n`;
const CLIENT_SECRET = "fixture0gate0client0secret0abcdef01234567";
const STATE = "g".repeat(43);
const ACCOUNT = "123456789012";
const AGENTS_SUBJECT = "repo:tjgionet@14298783/minimum-viable-factory@1493830813:environment:factory-agents";
const GATE_SUBJECT = "repo:tjgionet@14298783/minimum-viable-factory@1493830813:environment:factory-gate";

const manifest = () => gateAppManifest({ name: "factory-gate-tjgionet", homepage: HOMEPAGE, redirectUrl: REDIRECT });
const stack = () => factoryGate({ region: "us-east-1", accountId: ACCOUNT, subject: GATE_SUBJECT });

// ---- the app ----

test("the gate app may write contents and pull requests and read checks, and nothing else", () => {
  assert.deepEqual({ ...GATE_APP_PERMISSIONS }, { contents: "write", pull_requests: "write", checks: "read", metadata: "read" });
  assert.ok(Object.isFrozen(GATE_APP_PERMISSIONS));
  for (const p of ["administration", "actions", "workflows", "secrets", "environments", "members"]) {
    assert.ok(!(p in GATE_APP_PERMISSIONS), `no ${p} permission (ADR-0022 point 6)`);
  }
});

test("the manifest asks for the gate's permissions, is private, and has no webhook, events or sign-in", () => {
  const m = manifest();
  assert.deepEqual(m.default_permissions, { ...GATE_APP_PERMISSIONS });
  assert.deepEqual(m.default_events, []);
  assert.equal(m.public, false, "installable only on the owner's account");
  assert.equal(m.hook_attributes.active, false);
  assert.equal(m.request_oauth_on_install, false);
  assert.deepEqual(m.callback_urls, [], "no one signs in with the gate app");
  assert.equal(m.name, "factory-gate-tjgionet");
  assert.equal(m.url, HOMEPAGE);
  assert.equal(m.redirect_url, REDIRECT);
});

test("GitHub sends the new app's code only to this computer", () => {
  for (const redirectUrl of ["http://example.com:41234/created", "https://127.0.0.1:41234/created", "http://localhost:41234/created", "http://127.0.0.2:41234/created"]) {
    assert.throws(() => gateAppManifest({ name: "x", homepage: HOMEPAGE, redirectUrl }), redirectUrl);
  }
});

function fakeGitHub(answer: Record<string, unknown> = { id: 777, slug: "factory-gate-tjgionet", client_id: "Iv23.gate", client_secret: CLIENT_SECRET, pem: PEM, webhook_secret: null, html_url: "https://github.com/apps/factory-gate-tjgionet" }, status = 201) {
  const calls: { method: string; url: string }[] = [];
  const fetch = async (url: string, init: any = {}) => {
    calls.push({ method: (init.method ?? "GET").toUpperCase(), url: String(url) });
    return new Response(JSON.stringify(answer), { status, headers: { "content-type": "application/json" } });
  };
  return { calls, fetch };
}

function secrets() {
  const put: [string, string][] = [];
  return { put, putSecret: async (id: string, value: string) => void put.push([id, value]) };
}

test("the code is exchanged at GitHub, and only the private key is kept, in the gate's secret", async () => {
  const gh = fakeGitHub();
  const s = secrets();
  const r = await convertGateApp({ code: "v1.gate123", state: STATE, expectedState: STATE, fetch: gh.fetch as any, putSecret: s.putSecret });
  assert.deepEqual(gh.calls, [{ method: "POST", url: "https://api.github.com/app-manifests/v1.gate123/conversions" }]);
  assert.deepEqual(s.put, [[GATE_SECRET_ID, PEM]], "the client secret is not kept anywhere");
  assert.deepEqual(r, { id: 777, slug: "factory-gate-tjgionet", htmlUrl: "https://github.com/apps/factory-gate-tjgionet" });
  const shown = JSON.stringify(r);
  assert.ok(!shown.includes(PEM) && !shown.includes(CLIENT_SECRET), "what the script shows holds no secret");
});

test("the gate's key never goes into a console secret", async () => {
  assert.notEqual(GATE_SECRET_ID, CONSOLE_SECRET_IDS.privateKey);
  assert.notEqual(GATE_SECRET_ID, CONSOLE_SECRET_IDS.clientSecret);
  assert.ok(!GATE_SECRET_ID.startsWith("factory-console/"));
});

test("a return with the wrong state, or a malformed code, is refused before GitHub is called", async () => {
  for (const [code, state] of [["v1.abc123", "other"], ["v1.abc123", ""], ["../../user", STATE], ["a/b", STATE], ["", STATE], ["abc?x=1", STATE]] as const) {
    const gh = fakeGitHub();
    const s = secrets();
    await assert.rejects(convertGateApp({ code, state, expectedState: STATE, fetch: gh.fetch as any, putSecret: s.putSecret }), `${code} ${state}`);
    assert.equal(gh.calls.length, 0);
    assert.equal(s.put.length, 0);
  }
  const gh = fakeGitHub();
  await assert.rejects(convertGateApp({ code: "v1.abc", state: "", expectedState: "", fetch: gh.fetch as any, putSecret: secrets().putSecret }), "an empty expected state matches nothing");
  assert.equal(gh.calls.length, 0);
});

test("an exchange GitHub refuses, or one missing the key or the app's identity, writes no secret", async () => {
  const cases = [
    fakeGitHub({ message: "Not Found" }, 404),
    fakeGitHub({ id: 1, slug: "x", pem: PEM, html_url: "https://github.com/apps/x" }, 422),
    fakeGitHub({ id: 1, slug: "x", client_secret: CLIENT_SECRET, html_url: "https://github.com/apps/x" }),
    fakeGitHub({ id: 1, slug: "x", pem: "not a key", html_url: "https://github.com/apps/x" }),
    fakeGitHub({ slug: "x", pem: PEM, html_url: "https://github.com/apps/x" }),
    fakeGitHub({ id: 1, pem: PEM, html_url: "https://github.com/apps/x" }),
    fakeGitHub({ id: 1, slug: "x", pem: PEM }),
    fakeGitHub({ id: 1, slug: "", pem: PEM, html_url: "https://github.com/apps/x" }),
  ];
  for (const gh of cases) {
    const s = secrets();
    await assert.rejects(convertGateApp({ code: "v1.abc", state: STATE, expectedState: STATE, fetch: gh.fetch as any, putSecret: s.putSecret }));
    assert.equal(s.put.length, 0);
  }
});

test("an error writing the key does not carry the key in its message", async () => {
  const s = { putSecret: async (_id: string, value: string) => { throw new Error(`AccessDenied writing ${value}`); } };
  const e = await convertGateApp({ code: "v1.abc", state: STATE, expectedState: STATE, fetch: fakeGitHub().fetch as any, putSecret: s.putSecret })
    .then(() => undefined, (err: unknown) => err);
  assert.ok(e instanceof Error);
  assert.ok(!e.message.includes(PEM) && !e.message.includes("fixtureGATEmaterial") && !String(e.stack).includes("fixtureGATEmaterial"));
  assert.ok(e.message.includes(GATE_SECRET_ID), "it says which secret failed");
  // An error that quotes only one line of the key does not pass that line on either.
  const line = PEM.split("\n")[1]!;
  const s2 = { putSecret: async () => { throw new Error(`InvalidRequest near ${line}`); } };
  const e2 = await convertGateApp({ code: "v1.abc", state: STATE, expectedState: STATE, fetch: fakeGitHub().fetch as any, putSecret: s2.putSecret })
    .then(() => undefined, (err: unknown) => err);
  assert.ok(e2 instanceof Error && !e2.message.includes(line));
});

test("the factory-gate environment is created limited to main", () => {
  const calls = gateEnvironmentRequests("tjgionet/minimum-viable-factory");
  assert.deepEqual(calls, [
    {
      method: "PUT",
      path: "repos/tjgionet/minimum-viable-factory/environments/factory-gate",
      body: { deployment_branch_policy: { protected_branches: false, custom_branch_policies: true } },
    },
    {
      method: "POST",
      path: "repos/tjgionet/minimum-viable-factory/environments/factory-gate/deployment-branch-policies",
      body: { name: "main", type: "branch" },
    },
  ]);
  assert.equal(GATE_ENVIRONMENT, "factory-gate");
  for (const bad of ["tjgionet", "a/b/c", "tjgionet/../x", "tj gionet/x", ""]) {
    assert.throws(() => gateEnvironmentRequests(bad), bad);
  }
});

// ---- the stack ----

test("the gate subject is the agents' subject for the same repository, in the factory-gate environment", () => {
  assert.equal(gateSubject(AGENTS_SUBJECT), GATE_SUBJECT);
  for (const bad of ["", "repo:*:environment:factory-agents", "repo:tjgionet/minimum-viable-factory:environment:factory-agents",
    AGENTS_SUBJECT.replace("factory-agents", "other"), `${AGENTS_SUBJECT}x`, `x${AGENTS_SUBJECT}`]) {
    assert.throws(() => gateSubject(bad), bad);
  }
});

test("the stack holds the gate's key in a secret with no value of its own", () => {
  const secrets = Object.values(stack().Resources).filter((r) => r.Type === "AWS::SecretsManager::Secret");
  assert.equal(secrets.length, 1);
  assert.equal(secrets[0]!.Properties.Name, GATE_SECRET_ID);
  assert.equal(secrets[0]!.Properties.SecretString, undefined, "setup:gate-app puts the value in");
  assert.equal(secrets[0]!.Properties.GenerateSecretString, undefined);
});

function roles() {
  return Object.entries(stack().Resources).filter(([, r]) => r.Type === "AWS::IAM::Role");
}

test("one role, trusted only by a gate job in the factory-gate environment, through GitHub's existing OIDC provider", () => {
  const rs = roles();
  assert.equal(rs.length, 1);
  const role = rs[0]![1].Properties;
  assert.equal(role.RoleName, GATE_ROLE_NAME);
  assert.ok(role.MaxSessionDuration <= 3600);
  const st = role.AssumeRolePolicyDocument.Statement;
  assert.equal(st.length, 1);
  assert.equal(st[0].Effect, "Allow");
  assert.equal(st[0].Action, "sts:AssumeRoleWithWebIdentity");
  assert.deepEqual(st[0].Principal, { Federated: `arn:aws:iam::${ACCOUNT}:oidc-provider/token.actions.githubusercontent.com` });
  assert.deepEqual(st[0].Condition, {
    StringEquals: { "token.actions.githubusercontent.com:sub": GATE_SUBJECT, "token.actions.githubusercontent.com:aud": "sts.amazonaws.com" },
  });
  const provider = Object.values(stack().Resources).filter((r) => r.Type === "AWS::IAM::OIDCProvider");
  assert.equal(provider.length, 0, "the provider is FactoryAgentAccess's; an account has only one per issuer");
});

test("the role may only read the gate's key", () => {
  const [[, role]] = roles() as [[string, any]];
  const statements = role.Properties.Policies.flatMap((p: any) => p.PolicyDocument.Statement);
  assert.deepEqual(statements, [{ Effect: "Allow", Action: "secretsmanager:GetSecretValue", Resource: { Ref: Object.keys(stack().Resources).find((k) => stack().Resources[k]!.Type === "AWS::SecretsManager::Secret") } }]);
  assert.equal(role.Properties.ManagedPolicyArns, undefined);
});

test("the key's own policy refuses every reader but the gate's role", () => {
  const t = stack();
  const secretKey = Object.keys(t.Resources).find((k) => t.Resources[k]!.Type === "AWS::SecretsManager::Secret")!;
  const policies = Object.values(t.Resources).filter((r) => r.Type === "AWS::SecretsManager::ResourcePolicy");
  assert.equal(policies.length, 1);
  const p = policies[0]!.Properties;
  assert.deepEqual(p.SecretId, { Ref: secretKey });
  assert.equal(p.BlockPublicPolicy, true);
  const deny = p.ResourcePolicy.Statement.filter((s: any) => s.Effect === "Deny");
  assert.equal(deny.length, 1);
  assert.equal(deny[0].Principal, "*");
  assert.deepEqual([deny[0].Action].flat(), ["secretsmanager:GetSecretValue"]);
  assert.equal(deny[0].Resource, "*");
  assert.deepEqual(deny[0].Condition, { ArnNotEquals: { "aws:PrincipalArn": `arn:aws:iam::${ACCOUNT}:role/${GATE_ROLE_NAME}` } });
  assert.equal(p.ResourcePolicy.Statement.filter((s: any) => s.Effect === "Allow").length, 0, "the policy grants nothing");
});

test("nothing in the stack allows everything, calls a model, or makes a user or a key", () => {
  const text = JSON.stringify(stack());
  assert.doesNotMatch(text, /"Action":"\*"|"Action":\["\*"\]|"\w+:\*"/);
  assert.doesNotMatch(text, /bedrock/i);
  for (const r of Object.values(stack().Resources)) {
    assert.ok(!["AWS::IAM::User", "AWS::IAM::AccessKey", "AWS::IAM::ManagedPolicy"].includes(r.Type), r.Type);
  }
});

test("the template is deterministic and plain JSON", () => {
  assert.equal(JSON.stringify(stack()), JSON.stringify(stack()));
  assert.deepEqual(JSON.parse(JSON.stringify(stack())), stack());
});

test("invalid config is refused before anything is generated", () => {
  const ok = { region: "us-east-1", accountId: ACCOUNT, subject: GATE_SUBJECT };
  for (const c of [
    { ...ok, accountId: "12345" },
    { ...ok, region: "nowhere" },
    { ...ok, subject: AGENTS_SUBJECT },
    { ...ok, subject: "repo:*:environment:factory-gate" },
    { ...ok, subject: GATE_SUBJECT.replace("factory-gate", "factory-gate*") },
    { ...ok, subject: `x${GATE_SUBJECT}` },
  ]) {
    assert.throws(() => factoryGate(c), JSON.stringify(c));
  }
});
