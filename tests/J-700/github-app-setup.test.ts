// J-700: the GitHub App is created by setup:github-app, which writes its private key and client secret straight into
// Secrets Manager (PRD-007, ADR-0021, SETUP.md 4.2). It uses GitHub's app manifest flow: the owner clicks Create on
// a pre-filled GitHub page, GitHub sends a one-time code back to a local address, and the code is exchanged for the
// app's credentials, which go to Secrets Manager through the AWS CLI's standard input. No secret is written to disk,
// put on a command line, printed, or kept in the repository.
// No network or AWS calls: fetch and the AWS CLI are injected.
// Locked once merged: an implementation pull request may not change it (ADR-0005).
//
// The implementation is infra/setup/github-app.ts. It exports:
//   SECRET_IDS                      { privateKey, clientSecret }: the Secrets Manager names the stack creates
//   appManifest({ name, consoleUrl, homepage, redirectUrl }) -> the GitHub App manifest
//   manifestForm(manifest, state) -> HTML for the local page: one form that posts the manifest to GitHub
//   convert({ code, state, expectedState, fetch, putSecret }) -> Promise<{ id, slug, clientId, htmlUrl }>
//   putSecretCommand(secretId, region) -> the AWS CLI arguments; the value goes on standard input
import { test } from "node:test";
import assert from "node:assert/strict";
import { SECRET_IDS, appManifest, manifestForm, convert, putSecretCommand } from "../../infra/setup/github-app.ts";
import { GITHUB_APP_PERMISSIONS } from "../../src/console/github-app.ts";
import { factoryConsole } from "../../infra/stacks/factory-console.ts";

const CONSOLE_URL = "https://abc123.lambda-url.us-east-1.on.aws/";
const REDIRECT = "http://127.0.0.1:41234/created";
const HOMEPAGE = "https://github.com/tjgionet/minimum-viable-factory";
// A made-up key, built from pieces so that no file holds anything shaped like a real private key.
const KEY_LABEL = ["RSA", "PRIVATE", "KEY"].join(" ");
const PEM = `-----BEGIN ${KEY_LABEL}-----\nfixtureKEYmaterial0123456789\n-----END ${KEY_LABEL}-----\n`;
const CLIENT_SECRET = "fixture0client0secret0abcdef0123456789abcd";
const STATE = "s".repeat(43);

const manifest = () => appManifest({ name: "factory-console-tjgionet", consoleUrl: CONSOLE_URL, homepage: HOMEPAGE, redirectUrl: REDIRECT });

test("the secret names are the ones the console stack creates", () => {
  const t = factoryConsole({
    region: "us-east-1",
    accountId: "123456789012",
    modelIds: ["arn:aws:bedrock:us-east-1:123456789012:inference-profile/us.anthropic.claude-sonnet-4-6"],
    frontReservedConcurrency: 2,
  });
  assert.equal(t.Resources.GitHubAppPrivateKey!.Properties.Name, SECRET_IDS.privateKey);
  assert.equal(t.Resources.GitHubAppClientSecret!.Properties.Name, SECRET_IDS.clientSecret);
});

test("the app asks for the console's permissions and nothing more, has no webhook or events, and is private", () => {
  const m = manifest();
  assert.deepEqual(m.default_permissions, { ...GITHUB_APP_PERMISSIONS });
  assert.deepEqual(m.default_events, []);
  assert.equal(m.public, false, "installable only on the owner's account");
  assert.equal(m.hook_attributes.active, false);
  assert.equal(m.request_oauth_on_install, false);
  assert.equal(m.name, "factory-console-tjgionet");
  assert.equal(m.url, HOMEPAGE);
});

test("sign-in comes back only to the console's own callback, and creation only to the local address", () => {
  const m = manifest();
  assert.deepEqual(m.callback_urls, ["https://abc123.lambda-url.us-east-1.on.aws/callback"]);
  assert.equal(m.redirect_url, REDIRECT);
  assert.throws(() => appManifest({ name: "x", consoleUrl: "http://abc123.lambda-url.us-east-1.on.aws/", homepage: HOMEPAGE, redirectUrl: REDIRECT }), "the console must be https");
  assert.throws(() => appManifest({ name: "x", consoleUrl: CONSOLE_URL, homepage: HOMEPAGE, redirectUrl: "http://example.com:41234/created" }), "creation comes back only to this computer");
});

test("the local page is one form that posts the manifest to GitHub's new-app page with the state", () => {
  const html = manifestForm(manifest(), STATE);
  const forms = html.match(/<form\b[^>]*>/g) ?? [];
  assert.equal(forms.length, 1);
  assert.match(forms[0]!, /method="post"/i);
  assert.ok(forms[0]!.includes(`action="https://github.com/settings/apps/new?state=${STATE}"`));
  const value = html.match(/<input[^>]*name="manifest"[^>]*value="([^"]*)"/)?.[1] ?? "";
  const decoded = value.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
  assert.deepEqual(JSON.parse(decoded), manifest(), "the manifest survives the page intact");
  assert.doesNotMatch(html, /<script\b/i, "no script: the owner clicks the button");
});

function fakeGitHub(answer: Record<string, unknown> = { id: 123, slug: "factory-console-tjgionet", client_id: "Iv23.fixture", client_secret: CLIENT_SECRET, pem: PEM, webhook_secret: null, html_url: "https://github.com/apps/factory-console-tjgionet" }, status = 201) {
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

test("the code is exchanged at GitHub, and the private key and client secret go straight to their secrets", async () => {
  const gh = fakeGitHub();
  const s = secrets();
  const r = await convert({ code: "v1.abc123", state: STATE, expectedState: STATE, fetch: gh.fetch as any, putSecret: s.putSecret });
  assert.deepEqual(gh.calls, [{ method: "POST", url: "https://api.github.com/app-manifests/v1.abc123/conversions" }]);
  assert.deepEqual(s.put, [[SECRET_IDS.privateKey, PEM], [SECRET_IDS.clientSecret, CLIENT_SECRET]]);
  assert.deepEqual(r, { id: 123, slug: "factory-console-tjgionet", clientId: "Iv23.fixture", htmlUrl: "https://github.com/apps/factory-console-tjgionet" });
  const shown = JSON.stringify(r);
  assert.ok(!shown.includes(PEM) && !shown.includes(CLIENT_SECRET), "what the script shows holds no secret");
});

test("a return with the wrong state, or a malformed code, is refused before GitHub is called", async () => {
  for (const [code, state] of [["v1.abc123", "other"], ["v1.abc123", ""], ["../../user", STATE], ["a/b", STATE], ["", STATE], ["abc?x=1", STATE]] as const) {
    const gh = fakeGitHub();
    const s = secrets();
    await assert.rejects(convert({ code, state, expectedState: STATE, fetch: gh.fetch as any, putSecret: s.putSecret }), `${code} ${state}`);
    assert.equal(gh.calls.length, 0);
    assert.equal(s.put.length, 0);
  }
});

test("an exchange GitHub refuses, or one missing a credential, writes no secret", async () => {
  const cases = [
    fakeGitHub({ message: "Not Found" }, 404),
    // An error status is a refusal even when the body looks like a complete answer.
    fakeGitHub({ id: 1, slug: "x", client_id: "Iv23.x", client_secret: CLIENT_SECRET, pem: PEM, html_url: "https://github.com/apps/x" }, 422),
    fakeGitHub({ id: 1, slug: "x", client_id: "Iv23.x", client_secret: CLIENT_SECRET, html_url: "https://github.com/apps/x" }),
    fakeGitHub({ id: 1, slug: "x", client_id: "Iv23.x", pem: PEM, html_url: "https://github.com/apps/x" }),
    fakeGitHub({ id: 1, slug: "x", client_secret: CLIENT_SECRET, pem: PEM, html_url: "https://github.com/apps/x" }),
  ];
  for (const gh of cases) {
    const s = secrets();
    await assert.rejects(convert({ code: "v1.abc", state: STATE, expectedState: STATE, fetch: gh.fetch as any, putSecret: s.putSecret }));
    assert.equal(s.put.length, 0);
  }
});

test("an error from the exchange does not carry a credential in its message", async () => {
  // Even an error that quotes the value it was given must not pass the value on.
  const s = { putSecret: async (_id: string, value: string) => { throw new Error(`AccessDenied writing ${value}`); } };
  const gh = fakeGitHub();
  const e = await convert({ code: "v1.abc", state: STATE, expectedState: STATE, fetch: gh.fetch as any, putSecret: s.putSecret }).then(
    () => undefined,
    (err: unknown) => err,
  );
  assert.ok(e instanceof Error);
  assert.ok(!e.message.includes(PEM) && !e.message.includes(CLIENT_SECRET) && !String(e.stack).includes(CLIENT_SECRET));
});

test("a secret goes to the AWS CLI on standard input, never on its command line", () => {
  const args = putSecretCommand(SECRET_IDS.clientSecret, "us-east-1");
  assert.deepEqual(args, [
    "secretsmanager", "put-secret-value",
    "--secret-id", SECRET_IDS.clientSecret,
    "--secret-string", "file:///dev/stdin",
    "--region", "us-east-1",
    "--query", "VersionId", "--output", "text",
  ]);
});
