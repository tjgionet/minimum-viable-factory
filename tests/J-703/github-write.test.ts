// J-703 (part A): pusher's GitHub access, through the console's GitHub App (ADR-0014, ADR-0021 point 4, H3).
// pusher signs a short-lived app JWT with the app's private key, asks for an installation token limited to the one
// factory repository and to contents and pull requests, then makes only the calls that open an outcome's pull
// request. It never writes to main and has no merge call at all.
// The test makes a throwaway RSA key at run time, so no file holds anything shaped like a key.
// Locked once merged: an implementation pull request may not change it (ADR-0005).
//
// The implementation is src/console/github-write.ts. It exports:
//   githubAppClient({ fetch, appId, privateKey, repository, now }) -> { mainSha, fileExists, createBranch, putFile, openPr }
import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, createVerify } from "node:crypto";
import { githubAppClient } from "../../src/console/github-write.ts";

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const PRIVATE = privateKey.export({ type: "pkcs1", format: "pem" }).toString();
const REPO = "tjgionet/minimum-viable-factory";
const T0 = new Date("2026-12-19T12:00:00Z");
const API = "https://api.github.com";

type Call = { method: string; url: string; auth: string; body: any };
function fakeFetch(o: { existing?: string[]; branchExists?: boolean } = {}) {
  const calls: Call[] = [];
  const fetch = async (url: string, init: any = {}) => {
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries(init.headers ?? {})) headers[k.toLowerCase()] = String(v);
    const call = { method: (init.method ?? "GET").toUpperCase(), url: String(url), auth: headers.authorization ?? "", body: init.body ? JSON.parse(init.body) : undefined };
    calls.push(call);
    const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    const u = new URL(call.url);
    if (call.method === "GET" && u.pathname === `/repos/${REPO}/installation`) return json(200, { id: 77 });
    if (call.method === "POST" && u.pathname === "/app/installations/77/access_tokens") return json(201, { token: "ghs_fixtureInstallationToken", expires_at: "2026-12-19T13:00:00Z" });
    if (call.method === "GET" && u.pathname === `/repos/${REPO}/git/ref/heads/main`) return json(200, { object: { sha: "b".repeat(40) } });
    if (call.method === "GET" && u.pathname.startsWith(`/repos/${REPO}/contents/`)) {
      const path = decodeURIComponent(u.pathname.slice(`/repos/${REPO}/contents/`.length));
      return (o.existing ?? []).includes(path) ? json(200, { path }) : json(404, { message: "Not Found" });
    }
    if (call.method === "POST" && u.pathname === `/repos/${REPO}/git/refs`) return o.branchExists ? json(422, { message: "Reference already exists" }) : json(201, {});
    if (call.method === "PUT" && u.pathname.startsWith(`/repos/${REPO}/contents/`)) return json(201, {});
    if (call.method === "POST" && u.pathname === `/repos/${REPO}/pulls`) return json(201, { html_url: `https://github.com/${REPO}/pull/201` });
    return json(404, { message: "Not Found" });
  };
  return { calls, fetch };
}

const client = (f: ReturnType<typeof fakeFetch>) => githubAppClient({ fetch: f.fetch as any, appId: 6292632, privateKey: PRIVATE, repository: REPO, now: () => T0 });

async function openOne(f: ReturnType<typeof fakeFetch>) {
  const gh = client(f);
  assert.equal(await gh.fileExists("outcomes/x.md"), false);
  const sha = await gh.mainSha();
  await gh.createBranch("outcome/abc", sha);
  await gh.putFile("outcome/abc", "outcomes/x.md", "# X\n", "Outcome: X");
  return gh.openPr("outcome/abc", "Outcome: X", "body");
}

test("pusher signs a short-lived app JWT with the app's key, as the app", async () => {
  const f = fakeFetch();
  await openOne(f);
  const jwtCall = f.calls.find((c) => c.url === `${API}/repos/${REPO}/installation`)!;
  const jwt = jwtCall.auth.replace(/^Bearer /, "");
  const [h, p, s] = jwt.split(".");
  const header = JSON.parse(Buffer.from(h!, "base64url").toString());
  const payload = JSON.parse(Buffer.from(p!, "base64url").toString());
  assert.deepEqual(header, { alg: "RS256", typ: "JWT" });
  assert.equal(payload.iss, "6292632");
  const now = Math.floor(T0.getTime() / 1000);
  assert.ok(payload.iat <= now && payload.iat >= now - 120, "issued just before now, allowing for clock drift");
  assert.ok(payload.exp > now && payload.exp - payload.iat <= 600, "lasts at most ten minutes, GitHub's limit");
  const ok = createVerify("RSA-SHA256").update(`${h}.${p}`).verify(publicKey, Buffer.from(s!, "base64url"));
  assert.ok(ok, "signed with the app's private key");
});

test("the installation token is limited to the factory repository, and to contents and pull requests", async () => {
  const f = fakeFetch();
  await openOne(f);
  const tokenCalls = f.calls.filter((c) => c.url.endsWith("/access_tokens"));
  assert.ok(tokenCalls.length >= 1);
  for (const t of tokenCalls) {
    assert.deepEqual(t.body, { repositories: ["minimum-viable-factory"], permissions: { contents: "write", pull_requests: "write" } });
    assert.match(t.auth, /^Bearer [\w-]+\.[\w-]+\.[\w-]+$/, "asked for with the app JWT");
  }
  for (const c of f.calls.filter((c) => c.url.startsWith(`${API}/repos/${REPO}/`) && !c.url.endsWith("/installation"))) {
    assert.equal(c.auth, "Bearer ghs_fixtureInstallationToken", `${c.method} ${c.url} uses the installation token`);
  }
});

test("opening a pull request makes only these calls: no write to main, no merge", async () => {
  const f = fakeFetch();
  assert.equal(await openOne(f), `https://github.com/${REPO}/pull/201`);
  const repoCalls = f.calls.filter((c) => !c.url.endsWith("/installation") && !c.url.endsWith("/access_tokens"));
  assert.deepEqual(repoCalls.map((c) => `${c.method} ${new URL(c.url).pathname}`), [
    `GET /repos/${REPO}/contents/outcomes/x.md`,
    `GET /repos/${REPO}/git/ref/heads/main`,
    `POST /repos/${REPO}/git/refs`,
    `PUT /repos/${REPO}/contents/outcomes/x.md`,
    `POST /repos/${REPO}/pulls`,
  ]);
  const [, , ref, put, pr] = repoCalls;
  assert.deepEqual(ref!.body, { ref: "refs/heads/outcome/abc", sha: "b".repeat(40) });
  assert.equal(put!.body.branch, "outcome/abc");
  assert.equal(Buffer.from(put!.body.content, "base64").toString(), "# X\n");
  assert.deepEqual({ head: pr!.body.head, base: pr!.body.base }, { head: "outcome/abc", base: "main" });
  assert.ok(!f.calls.some((c) => /\/merge|\/merges|auto-merge|enablePullRequestAutoMerge/i.test(c.url) || c.method === "PATCH"), "nothing merges");
});

test("the client refuses to write to any branch but an outcome branch", async () => {
  const gh = client(fakeFetch());
  for (const branch of ["main", "refs/heads/main", "factory-state", "outcome/../main", "outcome/", "x/outcome/a"]) {
    await assert.rejects(gh.createBranch(branch, "b".repeat(40)), branch);
    await assert.rejects(gh.putFile(branch, "outcomes/x.md", "x", "m"), branch);
  }
});

test("an existing file is reported, an existing branch is a named error, and other GitHub errors throw", async () => {
  const gh = client(fakeFetch({ existing: ["outcomes/x.md"], branchExists: true }));
  assert.equal(await gh.fileExists("outcomes/x.md"), true);
  await assert.rejects(gh.createBranch("outcome/abc", "b".repeat(40)), (e: Error) => e.name === "BranchExists");
  const down = githubAppClient({ fetch: (async () => new Response("{}", { status: 500 })) as any, appId: 1, privateKey: PRIVATE, repository: REPO, now: () => T0 });
  await assert.rejects(down.mainSha());
  await assert.rejects(down.fileExists("outcomes/x.md"));
});

test("an error does not carry the installation token or the key", async () => {
  const f = fakeFetch({ branchExists: true });
  const gh = client(f);
  const e = await gh.createBranch("outcome/abc", "b".repeat(40)).then(() => undefined, (x: unknown) => x);
  assert.ok(e instanceof Error);
  assert.ok(!String(e.message).includes("ghs_fixtureInstallationToken"));
  assert.ok(!String(e.stack).includes("PRIVATE"));
});
