// J-180 (ADR-0049 points 3, 4 and 6; ADR-0048): the owner starts a project from the console by naming its repository and
// setting its budget. The owner, 2026-12-26: "When you create a new project you set a monthly budget and the repo."
//
//   src/console/project.ts   projectChange({ repository, usd, every: "month" | "once" }, { factoryRepository, now }) -> the
//     one budgets entry it makes, its text and that text's SHA-256; PROJECT_REFUSALS; BUDGETS_PATH
//   src/console/front.ts     POST /project { repository, usd, every }: without sha256, the exact change; with it, startProject
//     passes the request to pusher. GET /?view=new is the page. FrontDeps gains startProject?, and projects.steps?
//   src/console/pusher.ts    the event { session, project, sha256 }: makes the entry again, refuses another hash, and opens a
//     pull request on project/<hash> that adds that entry to enterprise/budgets.json and nothing else
//   src/gate/outcome-merge.ts  decideProjectPr(facts and before, the file on main): vouched for as an outcome's is, and
//     exactly one new project's entry added at the end
// No network. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { factoryConsole } from "../../infra/stacks/factory-console.ts";
import { frontApp } from "../../src/console/front.ts";
import { githubAppClient } from "../../src/console/github-write.ts";
import { BUDGETS_PATH, projectChange, PROJECT_REFUSALS as P } from "../../src/console/project.ts";
import { pusherApp } from "../../src/console/pusher.ts";
import { COOKIE_NAME, issueSession } from "../../src/console/session.ts";
import { decideProjectPr, gateOutcomes, OUTCOME_GATE_REASONS as R } from "../../src/gate/outcome-merge.ts";

const KEY = "k".repeat(16) + "0123456789abcdefghijklmnopqrstuv";
const OWNER_ID = 14298783;
const FACTORY = "tjgionet/minimum-viable-factory";
const NOW = new Date("2026-12-26T12:00:00Z");
const GAME = { repository: "acme/game", usd: 10, every: "month" };
const make = (r: any = GAME, now = NOW) => projectChange(r, { factoryRepository: FACTORY, now });
const made = (r: any = GAME) => { const c = make(r); assert.ok(c.ok); return c; };
const OLD = { product: "acme/widget", monthlyUsd: 5, from: "2026-11", approvedBy: "owner", reason: "r", on: "2026-11-01" };
const file = (...entries: unknown[]) => JSON.stringify(entries, null, 2) + "\n";

test("a repository and an amount make one budget entry, for every month from this one or for this one only", () => {
  const approved = { approvedBy: "owner", on: "2026-12-26" };
  const { reason, ...monthly } = made().entry;
  assert.ok(reason.length > 0);
  assert.deepEqual(monthly, { product: "acme/game", monthlyUsd: 10, from: "2026-12", ...approved });
  const { reason: _r, ...once } = made({ ...GAME, every: "once" }).entry;
  assert.deepEqual(once, { product: "acme/game", extraUsd: 10, month: "2026-12", ...approved });
  assert.deepEqual(JSON.parse(made().text), made().entry, "what is shown is the entry");
});

test("the factory's own repository, a name that is not a repository's, and an amount that is not positive are refused", () => {
  const reason = (r: any) => { const c = make({ ...GAME, ...r }); return c.ok ? "ok" : c.reason; };
  assert.equal(reason({ repository: "TJGionet/Minimum-Viable-Factory" }), P.factoryRepository);
  for (const repository of ["game", "acme/", "acme/..", "acme/a/b", "https://github.com/acme/game", "acme/ga me", "", 7, undefined]) assert.equal(reason({ repository }), P.badRepository, String(repository));
  for (const usd of [0, -5, NaN, Infinity, "10", 10.001, undefined]) assert.equal(reason({ usd }), P.badAmount, String(usd));
  for (const every of ["year", undefined]) assert.equal(reason({ every }), P.badRequest, String(every));
});

// ---- front ----

function front(o: { listFails?: boolean; listed?: string[]; started?: boolean } = {}) {
  const sent: any[] = [];
  const source = (repository: string) => ({
    status: { stateFile: async () => undefined, actionsRuns: async () => [], productFile: async (f: string) => (repository === "acme/widget" && f === "graph.md" ? "# Graph\n" : undefined) },
    results: { productFile: async () => undefined, outcomeFile: async () => undefined, mergedPulls: async () => [], releases: async () => [] },
  });
  const deps: any = {
    config: { ownerId: OWNER_ID, clientId: "Iv1.x", repository: FACTORY, modelId: "m" },
    secrets: async () => ({ signingKey: KEY, clientSecret: "s".repeat(32) }),
    drafts: { get: async () => undefined, put: async () => {} }, states: { consume: async () => true },
    model: () => { throw new Error("no model is called"); }, github: () => { throw new Error("GitHub is not called"); },
    now: () => NOW, newId: () => "x", log: () => {},
    status: { source: source("acme/widget").status, repository: "acme/widget", requiredChecks: ["integration"] },
    projects: {
      list: async () => { if (o.listFails) throw new Error("down"); return o.listed ?? ["acme/widget"]; }, open: source, budgets: async () => [],
      steps: async () => [{ id: "repository", done: true }, { id: "starter-files", done: false }, { id: "main-protected", done: false }, { id: "gate-app", done: undefined }, { id: "records-protected", done: false }],
    },
    startProject: async (r: any) => { sent.push(r); return { ok: true, pr: "https://github.com/x/y/pull/1" }; },
  };
  const session = issueSession(KEY, OWNER_ID, NOW);
  const call = async (method: string, path: string, x: { query?: Record<string, string>; body?: unknown; type?: string; cookies?: string[] } = {}) => {
    let head: any; let text = "";
    await frontApp(deps)({
      rawPath: path, rawQueryString: new URLSearchParams(x.query ?? {}).toString(), queryStringParameters: x.query ?? {}, cookies: x.cookies ?? [`${COOKIE_NAME}=${session}`],
      headers: { "content-type": x.type ?? "application/json" }, isBase64Encoded: false, ...(x.body === undefined ? {} : { body: JSON.stringify(x.body) }), requestContext: { http: { method, path } },
    }, (h: any) => { head = h; return { write: (c: string) => { text += c; }, end: () => {} }; });
    return { status: head.statusCode as number, body: text, headers: head.headers };
  };
  return { call, sent, session };
}
const reasonOf = (r: { body: string }) => JSON.parse(r.body).reason;

test("the console shows the exact change first, and starts the project only with that change's hash", async () => {
  const f = front();
  const shown = await f.call("POST", "/project", { body: GAME });
  assert.equal(shown.status, 200);
  assert.deepEqual(JSON.parse(shown.body), { ok: true, change: made().text, sha256: made().sha256 });
  assert.deepEqual(f.sent, [], "showing it opens nothing");
  const wrong = await f.call("POST", "/project", { body: { ...GAME, usd: 100, sha256: made().sha256 } });
  assert.deepEqual([wrong.status, reasonOf(wrong)], [409, P.changedAfterApproval]);
  assert.deepEqual(f.sent, []);
  const r = await f.call("POST", "/project", { body: { ...GAME, sha256: made().sha256 } });
  assert.deepEqual(JSON.parse(r.body), { ok: true, pr: "https://github.com/x/y/pull/1" });
  assert.deepEqual(f.sent, [{ session: f.session, project: GAME, sha256: made().sha256 }]);
});

test("a project that exists, an unreadable list, a stranger and a cross-site form start nothing", async () => {
  const body = { ...GAME, sha256: made().sha256 };
  const f = front({ listed: ["Acme/Game"] });
  assert.equal(reasonOf(await f.call("POST", "/project", { body })), P.alreadyExists);
  assert.equal((await f.call("POST", "/project", { body, cookies: [] })).status, 401);
  assert.equal((await f.call("POST", "/project", { body, type: "text/plain" })).status, 415);
  const down = front({ listFails: true });
  assert.equal((await down.call("POST", "/project", { body })).status, 502);
  assert.deepEqual([...f.sent, ...down.sent], []);
});

test("both views lead to the New project page, and the factory manager sees what is left to set up", async () => {
  const f = front({ listed: ["acme/widget", "acme/game"] });
  for (const view of ["owner", "manager"]) assert.match((await f.call("GET", "/", { query: { view } })).body, /<a [^>]*data-view="new"/, view);
  const page = await f.call("GET", "/", { query: { view: "new" } });
  for (const id of ["repository", "usd", "every"]) assert.ok(page.body.includes(`id="${id}"`), id);
  assert.equal((page.body.match(/<script\b/g) ?? []).length, 1);
  assert.match(page.headers["content-security-policy"], /form-action 'none'/);
  const manager = (await f.call("GET", "/", { query: { view: "manager" } })).body;
  assert.deepEqual([...manager.matchAll(/data-setup="([^"]+)"/g)].map((m) => m[1]), ["acme/game"], "a project that has started is set up");
  assert.deepEqual([...manager.matchAll(/data-step="([^"]+)" data-done="([^"]+)"/g)].map((m) => [m[1], m[2]]),
    [["repository", "true"], ["starter-files", "false"], ["main-protected", "false"], ["gate-app", "unknown"], ["records-protected", "false"]]);
  for (const m of manager.slice(manager.indexOf('id="setup"')).matchAll(/href="([^"]+)"/g)) assert.ok(m[1]!.startsWith("https://github.com/"), m[1]);
  assert.match(manager, /setup:product -- --repository acme\/game --apply/);
});

// ---- pusher ----

function pusher(o: { before?: string; branchExists?: boolean } = {}) {
  const calls: any[] = [];
  const github = async () => ({
    mainSha: async () => "a".repeat(40), fileExists: async () => { throw new Error("not an outcome"); },
    readMain: async (path: string) => { assert.equal(path, BUDGETS_PATH); return o.before === undefined ? undefined : { text: o.before, sha: "blob1" }; },
    createBranch: async (b: string) => { calls.push(["branch", b]); if (o.branchExists) throw Object.assign(new Error("x"), { name: "BranchExists" }); },
    putFile: async (...a: any[]) => void calls.push(["put", ...a]), openPr: async (h: string) => { calls.push(["pr", h]); return "https://github.com/x/y/pull/2"; },
  });
  const run = pusherApp({ signingKey: async () => KEY, ownerId: OWNER_ID, repository: FACTORY, drafts: { get: async () => { throw new Error("no draft is read"); } }, github, projects: github, now: () => NOW, log: () => {} });
  return { calls, run: (e: any = {}) => run({ session: issueSession(KEY, OWNER_ID, NOW), project: GAME, sha256: made().sha256, ...e }) };
}

test("pusher opens a pull request that adds that entry to the budgets and nothing else", async () => {
  const p = pusher({ before: file(OLD) });
  assert.deepEqual(await p.run(), { ok: true, pr: "https://github.com/x/y/pull/2" });
  const branch = `project/${made().sha256.slice(0, 32)}`;
  assert.deepEqual(p.calls.map((c) => c[0]), ["branch", "put", "pr"]);
  assert.deepEqual(p.calls[1].slice(1, 4), [branch, BUDGETS_PATH, file(OLD, made().entry)]);
  assert.equal(p.calls[1][5], "blob1", "over the version it read, so a change in between is refused");
  const first = pusher();
  await first.run();
  assert.equal(first.calls[1][3], file(made().entry), "the first project makes the file");
});

test("pusher trusts nothing it is told: session, hash, amount and existing projects are checked again", async () => {
  const p = pusher({ before: file({ ...OLD, product: "Acme/Game" }) });
  assert.equal(((await p.run()) as any).reason, P.alreadyExists);
  for (const [e, reason] of [[{ session: "x" }, "no_valid_session"], [{ sha256: "0".repeat(64) }, P.changedAfterApproval], [{ project: { ...GAME, usd: 999 } }, P.changedAfterApproval],
    [{ project: { ...GAME, usd: -1 } }, P.badAmount], [{ project: { ...GAME, repository: FACTORY } }, P.factoryRepository], [{ project: null }, P.badRepository]] as const) {
    assert.equal(((await p.run(e)) as any).reason, reason, JSON.stringify(e));
  }
  assert.deepEqual(p.calls, []);
  assert.equal(((await pusher({ branchExists: true }).run()) as any).reason, P.alreadyOpen);
});

test("pusher's GitHub client writes the budgets only on a project's branch, and nothing else there", async () => {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });
  const writes: any[] = [];
  const answer = (j: unknown) => ({ ok: true, status: 200, json: async () => j }) as any;
  const fetch = async (url: string, init: any = {}) => {
    if (url.endsWith("/installation")) return answer({ id: 1 });
    if (url.endsWith("/access_tokens")) return answer({ token: "t" });
    if (init.method === "PUT") writes.push([new URL(url).pathname, JSON.parse(init.body)]);
    return answer({});
  };
  const gh = githubAppClient({ fetch: fetch as any, appId: 1, privateKey, repository: FACTORY, now: () => NOW });
  const branch = `project/${"a".repeat(32)}`;
  await gh.putFile(branch, BUDGETS_PATH, "[]\n", "m", "blob1");
  assert.equal(writes.length, 1);
  assert.deepEqual([writes[0][1].branch, writes[0][1].sha], [branch, "blob1"]);
  for (const [b, path] of [[branch, "outcomes/x.md"], [branch, "enterprise/waivers.json"], ["outcome/abc", BUDGETS_PATH], ["project/main", BUDGETS_PATH], ["main", BUDGETS_PATH]] as const) {
    await assert.rejects(gh.putFile(b, path, "x", "m"), `${b} ${path}`);
  }
  assert.equal(writes.length, 1);
});

// ---- the gate ----

const APP = "factory-console-tjgionet[bot]";
const SHA = "c".repeat(40);
const pull = (o: any = {}) => ({ number: 9, user: { login: APP }, head: { ref: `project/${"a".repeat(32)}`, sha: SHA, repo: { full_name: FACTORY } }, base: { ref: "main" }, draft: false, ...o });
const commits = [{ sha: SHA, author: { login: APP }, committer: { login: "web-flow" }, commit: { verification: { verified: true } } }];
const checks = [{ name: "test", status: "completed", conclusion: "success" }];
const decide = (o: any = {}) => decideProjectPr({ pull: pull(), files: [{ filename: BUDGETS_PATH, status: "modified" }], commits, checks, before: file(OLD), content: file(OLD, made().entry), ...o }, { appLogin: APP, repository: FACTORY });

test("the gate merges a pull request that adds exactly one new project's entry", () => {
  assert.deepEqual(decide(), { merge: true });
  assert.deepEqual(decide({ files: [{ filename: BUDGETS_PATH, status: "added" }], before: undefined, content: file(made().entry) }), { merge: true });
});

test("the gate leaves any other change to the budgets, and any pull request GitHub does not vouch for", () => {
  const e = made().entry as any;
  const other = { ...e, product: "acme/other" };
  for (const [name, content] of Object.entries({
    "two entries": file(OLD, e, other), "another project's budget raised": file({ ...OLD, monthlyUsd: 500 }, e), "an entry removed": file(e), "more for a project that has one": file(OLD, { ...e, product: "ACME/Widget" }),
    "the factory itself": file(OLD, { ...e, product: FACTORY }), "a field of its own": file(OLD, { ...e, note: "x" }), "another reason": file(OLD, { ...e, reason: "x" }), "another month": file(OLD, { ...e, from: "2026-01" }),
    "nothing": file(OLD), "not a list": "{}", "other spacing": JSON.stringify([OLD, e]),
  })) assert.deepEqual(decide({ content }), { merge: false, reason: R.notOneProject }, name);
  assert.deepEqual(decide({ files: [{ filename: "enterprise/waivers.json", status: "modified" }] }), { merge: false, reason: R.notOneProject });
  assert.deepEqual(decide({ files: [{ filename: BUDGETS_PATH, status: "removed" }] }), { merge: false, reason: R.notAdded });
  assert.deepEqual(decide({ pull: pull({ user: { login: "someone" } }) }), { merge: false, reason: R.notConsoleApp });
  assert.deepEqual(decide({ pull: pull({ head: { ref: "outcome/x", sha: SHA, repo: { full_name: FACTORY } } }) }), { merge: false, reason: R.notOutcomeBranch });
  assert.deepEqual(decide({ commits: [...commits, ...commits] }), { merge: false, reason: R.notOneCommit });
  assert.deepEqual(decide({ checks: [{ name: "test", status: "completed", conclusion: "failure" }] }), { merge: false, reason: R.checksFailed });
});

test("the gate reads the budgets from main itself, and merges at the head it checked", async () => {
  const run = async (onMain: string) => {
    const merged: any[] = [];
    const r = await gateOutcomes({
      openPulls: async () => [pull()], files: async () => [{ filename: BUDGETS_PATH, status: "modified" }], commits: async () => commits, checkRuns: async () => checks,
      content: async (_p: string, ref: string) => (ref === SHA ? file(OLD, made().entry) : ref === "main" ? onMain : assert.fail(ref)), merge: async (n: number, sha: string) => void merged.push([n, sha]),
    } as any, { appLogin: APP, repository: FACTORY, log: () => {} });
    return { merged, left: r.left.map((l) => l.reason) };
  };
  assert.deepEqual(await run(file(OLD)), { merged: [[9, SHA]], left: [] });
  assert.deepEqual(await run(file({ ...OLD, monthlyUsd: 6 })), { merged: [], left: [R.notOneProject] }, "main moved on since");
});

test("starting projects gives no function of the console a new permission, and front still holds no GitHub credential", () => {
  const MODEL = "arn:aws:bedrock:us-east-1:123456789012:inference-profile/us.anthropic.claude-sonnet-4-6";
  const t = factoryConsole({
    region: "us-east-1", accountId: "123456789012", modelIds: [MODEL], frontReservedConcurrency: 2, pusher: { appId: 1 },
    front: { ownerId: OWNER_ID, clientId: "Iv1.x", repository: FACTORY, chatModelId: MODEL, status: { repository: "acme/widget", requiredChecks: ["integration"], everyProject: true } },
  } as any).Resources;
  const secrets = (role: string) => JSON.stringify(t[role]!.Properties.Policies).match(/GitHubApp[A-Za-z]+/g);
  assert.deepEqual(secrets("FrontRole"), ["GitHubAppClientSecret"], "only what completes the sign-in");
  assert.deepEqual(secrets("PusherRole"), ["GitHubAppPrivateKey"]);
  // The app's token is asked for the factory's repository alone, with contents and pull requests alone (tests/J-703).
  for (const f of ["FrontFunction", "PusherFunction"]) assert.doesNotMatch(t[f]!.Properties.Code.ZipFile as string, /administration|\/user\/repos|\/orgs\/[^"]*\/repos/);
});
