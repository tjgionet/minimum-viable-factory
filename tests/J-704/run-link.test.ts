// J-704: Run links to GitHub's own Run page (PRD-007, ADR-0014 point 4, ADR-0002).
// The page's Run button is a plain link to the factory workflow's page in GitHub, where the owner starts the run
// themselves. The console holds no credential that can start a run: no GitHub user token is kept after sign-in,
// and the GitHub App the console uses has no `actions` or `workflows` permission.
// The factory workflow is `.github/workflows/factory.yml`; it is built with the core loop (PRD-001).
// No network, AWS or GitHub calls: fetch is injected.
// Locked once merged: an implementation pull request may not change it (ADR-0005).
//
// The implementation is in src/console/. It exports:
//   run-link.ts    FACTORY_WORKFLOW                  the factory workflow's file name
//                  runPageUrl(repository) -> string  the workflow's page, where GitHub shows its Run workflow button
//                  runButton(repository) -> string   the page's Run button, as HTML
//   github-app.ts  GITHUB_APP_PERMISSIONS            the permissions the console's GitHub App asks for
//                  githubApi({ fetch, clientId, clientSecret }) -> GitHubApi (src/console/session.ts) with
//                  exchangeCode, getUser and revokeToken, which front uses to complete sign-in
//   session.ts     completeSignIn revokes the user token once it knows who signed in (github.revokeToken).
import { test } from "node:test";
import assert from "node:assert/strict";
import { FACTORY_WORKFLOW, runPageUrl, runButton } from "../../src/console/run-link.ts";
import { GITHUB_APP_PERMISSIONS, githubApi } from "../../src/console/github-app.ts";
import { completeSignIn, startSignIn } from "../../src/console/session.ts";
import { factoryConsole } from "../../infra/stacks/factory-console.ts";

const REPOSITORY = "tjgionet/minimum-viable-factory";
const RUN_PAGE = "https://github.com/tjgionet/minimum-viable-factory/actions/workflows/factory.yml";

test("the factory workflow is factory.yml", () => {
  assert.equal(FACTORY_WORKFLOW, "factory.yml");
});

test("the Run link points to this repository's factory workflow page in GitHub", () => {
  assert.equal(runPageUrl(REPOSITORY), RUN_PAGE);
  const u = new URL(runPageUrl(REPOSITORY));
  assert.equal(u.protocol, "https:");
  assert.equal(u.host, "github.com");
  assert.equal(u.search, "", "no query string: the link carries nothing but the address");
  assert.equal(u.hash, "");
});

test("a repository that is not owner/name is refused, so the link cannot be pointed elsewhere", () => {
  for (const bad of [
    "",
    "tjgionet",
    "tjgionet/",
    "/minimum-viable-factory",
    "tjgionet/minimum-viable-factory/extra",
    "tjgionet/..",
    "../minimum-viable-factory",
    "tjgionet/minimum-viable-factory?x=1",
    "tjgionet/minimum-viable-factory#x",
    "evil.example/x",
    "https://github.com/tjgionet/minimum-viable-factory",
    "tjgionet/mvf\"><script>",
    "tj gionet/mvf",
  ]) {
    assert.throws(() => runPageUrl(bad), `refused: ${JSON.stringify(bad)}`);
  }
});

test("the Run button is a plain link to the Run page, opened without handing GitHub the console's window", () => {
  const html = runButton(REPOSITORY);
  const anchors = html.match(/<a\b[^>]*>/g) ?? [];
  assert.equal(anchors.length, 1, "one link");
  const a = anchors[0]!;
  assert.match(a, new RegExp(`\\bhref="${RUN_PAGE.replace(/[.]/g, "\\.")}"`));
  assert.match(a, /\brel="[^"]*\bnoopener\b[^"]*"/);
  assert.match(a, /\brel="[^"]*\bnoreferrer\b[^"]*"/);
  assert.match(a, /\btarget="_blank"/);
  // Nothing on the button starts a run itself: no form, no script, no call to the console's backend.
  assert.doesNotMatch(html, /<form\b|<script\b|\bonclick\b|fetch\(|\/dispatches/i);
});

test("the console's GitHub App can write contents and pull requests, and has no actions or workflows permission", () => {
  assert.deepEqual(
    Object.entries(GITHUB_APP_PERMISSIONS).sort(),
    [["contents", "write"], ["metadata", "read"], ["pull_requests", "write"]],
  );
  for (const p of ["actions", "workflows", "administration", "secrets", "environments"]) {
    assert.ok(!(p in GITHUB_APP_PERMISSIONS), `no ${p} permission`);
  }
  assert.ok(Object.isFrozen(GITHUB_APP_PERMISSIONS), "the permissions cannot be widened at run time");
});

// A fixture of GitHub's API behind fetch.
const ACCESS_TOKEN = "ghu_fixtureAccessToken0123456789";
const CLIENT_ID = "Iv1.fixtureclient";
const CLIENT_SECRET = "fixture-client-secret-0123456789";
const OWNER_ID = 14298783;

function fakeFetch(userId = OWNER_ID) {
  const calls: { method: string; url: string; headers: Record<string, string>; body?: string }[] = [];
  const fetch = async (url: string | URL, init: any = {}) => {
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries(init.headers ?? {})) headers[k.toLowerCase()] = String(v);
    const call = { method: (init.method ?? "GET").toUpperCase(), url: String(url), headers, body: init.body };
    calls.push(call);
    const json = (status: number, body: unknown) =>
      new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    if (call.url === "https://github.com/login/oauth/access_token" && call.method === "POST") {
      return json(200, { access_token: ACCESS_TOKEN, token_type: "bearer" });
    }
    if (call.url === "https://api.github.com/user" && call.method === "GET") return json(200, { id: userId, login: "tjgionet" });
    if (call.url === `https://api.github.com/applications/${CLIENT_ID}/token` && call.method === "DELETE") return json(204, undefined);
    return json(404, { message: "Not Found" });
  };
  return { calls, fetch };
}

test("githubApi exchanges the code, reads the user, and revokes a user token, at GitHub's own addresses", async () => {
  const f = fakeFetch();
  const gh = githubApi({ fetch: f.fetch as any, clientId: CLIENT_ID, clientSecret: CLIENT_SECRET });
  assert.equal(await gh.exchangeCode("fixture-code"), ACCESS_TOKEN);
  assert.deepEqual(await gh.getUser(ACCESS_TOKEN), { id: OWNER_ID, login: "tjgionet" });
  await gh.revokeToken!(ACCESS_TOKEN);

  const [exchange, user, revoke] = f.calls;
  assert.equal(f.calls.length, 3);
  assert.equal(exchange!.method, "POST");
  assert.equal(exchange!.url, "https://github.com/login/oauth/access_token");
  assert.match(exchange!.headers.accept ?? "", /application\/json/);
  assert.ok(exchange!.body?.includes("fixture-code"));

  assert.equal(user!.url, "https://api.github.com/user");
  assert.equal(user!.headers.authorization, `Bearer ${ACCESS_TOKEN}`);

  // GitHub's revoke call is authenticated as the app (client ID and secret), with the token in the body.
  assert.equal(revoke!.method, "DELETE");
  assert.equal(revoke!.url, `https://api.github.com/applications/${CLIENT_ID}/token`);
  assert.equal(revoke!.headers.authorization, `Basic ${Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString("base64")}`);
  assert.deepEqual(JSON.parse(revoke!.body ?? "{}"), { access_token: ACCESS_TOKEN });
});

test("githubApi treats a GitHub error as a failed sign-in, not as a user", async () => {
  const gh = githubApi({
    fetch: (async () => new Response(JSON.stringify({ error: "bad_verification_code" }), { status: 200 })) as any,
    clientId: CLIENT_ID,
    clientSecret: CLIENT_SECRET,
  });
  await assert.rejects(gh.exchangeCode("expired-code"));
  // An error status is a failure even when the body looks like an answer.
  const down = githubApi({
    fetch: (async () => new Response(JSON.stringify({ id: OWNER_ID, login: "tjgionet", access_token: ACCESS_TOKEN }), { status: 500 })) as any,
    clientId: CLIENT_ID,
    clientSecret: CLIENT_SECRET,
  });
  await assert.rejects(down.exchangeCode("fixture-code"));
  await assert.rejects(down.getUser(ACCESS_TOKEN));
  await assert.rejects(down.revokeToken!(ACCESS_TOKEN));
});

const KEY = "k".repeat(16) + "0123456789abcdefghijklmnopqrstuv";
const T0 = new Date("2026-12-18T12:00:00Z");

async function signIn(userId: number) {
  const f = fakeFetch(userId);
  const gh = githubApi({ fetch: f.fetch as any, clientId: CLIENT_ID, clientSecret: CLIENT_SECRET });
  const { state, cookie } = startSignIn(KEY, T0);
  const stateCookie = cookie.split(";")[0]!.split("=").slice(1).join("=");
  const lines: string[] = [];
  const result = await completeSignIn({
    code: "fixture-code",
    state,
    stateCookie,
    states: { consume: async () => true },
    ownerId: OWNER_ID,
    signingKey: KEY,
    now: T0,
    github: gh,
    log: (l) => void lines.push(l),
  });
  return { result, calls: f.calls, lines };
}

test("front keeps no GitHub user token: sign-in revokes it once it knows who signed in", async () => {
  for (const userId of [OWNER_ID, 999]) {
    const { result, calls, lines } = await signIn(userId);
    assert.equal(result.ok, userId === OWNER_ID);
    const order = calls.map((c) => `${c.method} ${new URL(c.url).pathname}`);
    assert.deepEqual(order, ["POST /login/oauth/access_token", "GET /user", `DELETE /applications/${CLIENT_ID}/token`], `user ${userId}`);
    // The token is not returned, not in the cookie, and not logged.
    assert.ok(!JSON.stringify(result).includes(ACCESS_TOKEN), "the result holds no GitHub token");
    assert.ok(!lines.join("\n").includes(ACCESS_TOKEN), "no line holds the GitHub token");
  }
});

test("no backend function is configured with a GitHub token", () => {
  const t = factoryConsole({
    region: "us-east-1",
    accountId: "123456789012",
    modelIds: ["arn:aws:bedrock:us-east-1:123456789012:inference-profile/us.anthropic.claude-sonnet-4-6"],
    frontReservedConcurrency: 2,
  });
  const fns = Object.entries(t.Resources).filter(([, r]) => r.Type === "AWS::Lambda::Function");
  assert.ok(fns.length >= 2);
  for (const [id, r] of fns) {
    const text = JSON.stringify(r.Properties);
    assert.doesNotMatch(text, /gh[pousr]_|github_pat_/, `${id} holds no GitHub token value`);
    for (const name of Object.keys(r.Properties.Environment?.Variables ?? {})) {
      assert.doesNotMatch(name, /GITHUB_TOKEN|GH_TOKEN|USER_TOKEN|ACCESS_TOKEN|PAT\b/i, `${id}: no token variable ${name}`);
    }
  }
  // The only GitHub credentials in the stack are the app's private key (pusher) and client secret (front's sign-in).
  const secrets = Object.entries(t.Resources).filter(([, r]) => r.Type === "AWS::SecretsManager::Secret").map(([id]) => id).sort();
  assert.deepEqual(secrets, ["GitHubAppClientSecret", "GitHubAppPrivateKey", "SessionSigningKey"]);
});
