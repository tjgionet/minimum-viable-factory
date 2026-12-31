// J-266 (ADR-0049, ADR-0021): a conversation in the console has a link that opens it again, and an ended sign-in says so.
//   GET /?project=<owner/name>&draft=<id>   the page, with that conversation's messages and its draft
//   GET /signin?project=...&draft=...       comes back to that page after the sign-in, and to nowhere else
// The page's one script is run here on a stand-in for the browser. No network. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createContext, runInContext } from "node:vm";
import { frontApp } from "../../src/console/front.ts";
import { MAILBOX_SCRIPT } from "../../src/console/mailbox-page.ts";
import { COOKIE_NAME, STATE_COOKIE_NAME, issueSession } from "../../src/console/session.ts";

const KEY = "k".repeat(64), NOW = new Date("2026-12-31T12:00:00Z"), GAME = "acme/game", OTHER = "acme/other";
const ID = "3f2b8c1e-9a4d-4e2f-8b6a-1c2d3e4f5a6b", NONE = "00000000-0000-4000-8000-000000000000";
const saved = { id: ID, project: GAME, path: "outcomes/a.md", content: "# A\n", updatedAt: NOW.toISOString(), conversation: [
  { role: "user", text: 'I want <img src=x onerror="alert(1)"> a tone' }, { role: "assistant", text: "Which pitch?\nSay it." }] };

function world(o: { drafts?: Record<string, any> } = {}) {
  const drafts: Record<string, any> = o.drafts ?? { [ID]: saved };
  const source: any = new Proxy({}, { get: () => async () => { throw new Error("no records"); } });
  const handle = frontApp({
    config: { ownerId: 1, clientId: "c", repository: "acme/factory", modelId: "m" }, secrets: async () => ({ signingKey: KEY, clientSecret: "s" }),
    drafts: { get: async (id: string) => drafts[id], put: async () => {} }, states: { consume: async () => true }, model: () => {},
    github: () => ({ exchangeCode: async () => "t", getUser: async () => ({ id: 1, login: "o" }) }), now: () => NOW, newId: () => ID, log: () => {},
    status: { source, repository: GAME, requiredChecks: ["integration"] },
    projects: { list: async () => [GAME, OTHER], open: () => ({ status: source, results: source }), budgets: async () => [] },
  } as any);
  return async (path: string, cookies: string[] = [`${COOKIE_NAME}=${issueSession(KEY, 1, NOW)}`]) => {
    let head: any, body = "";
    const [rawPath, rawQueryString = ""] = path.split("?");
    await handle({ rawPath, rawQueryString, cookies, headers: {}, queryStringParameters: Object.fromEntries(new URLSearchParams(rawQueryString)), requestContext: { http: { method: "GET", path: rawPath } } } as any,
      ((h: any) => { head = h; return { write: (c: string) => { body += c; }, end: () => {} }; }) as any);
    return { status: head.statusCode as number, headers: head.headers, cookies: (head.cookies ?? []) as string[], body };
  };
}
const page = (project: string, draft: string) => `/?${new URLSearchParams({ project, draft })}`;

/** Runs the page's script with stand-ins for the elements it asks for. */
function browser(script: string, o: { draft?: string; url?: string; answers: (url: string, init?: any) => { status: number; body?: any; headers?: Record<string, string> } }) {
  const made: any[] = [];
  const element = (id = ""): any => {
    const on: Record<string, any> = {}, kids: any[] = [];
    let text = "";
    const e: any = { id, dataset: {}, hidden: false, disabled: false, value: "", on, kids,
      get textContent() { return text + kids.map((k) => typeof k === "string" ? k : k.textContent).join(""); }, set textContent(v: string) { text = v; kids.length = 0; },
      append: (...k: any[]) => void kids.push(...k), addEventListener: (n: string, f: any) => { on[n] = f; }, querySelector: (q: string) => (e.sub ??= {})[q] ??= element(q), querySelectorAll: () => [] };
    made.push(e);
    return e;
  };
  const ids: Record<string, any> = {}, byId = (id: string) => ids[id] ??= element(id);
  byId("chat").dataset = { repository: GAME, ...(o.draft === undefined ? {} : { draft: o.draft }) };
  const asked: { url: string; init?: any }[] = [], location = { href: o.url ?? `https://console.example/?project=${encodeURIComponent(GAME)}` };
  const fetch = async (url: string, init?: any) => {
    asked.push({ url, init });
    const a = o.answers(url, init), text = typeof a.body === "string" ? a.body : JSON.stringify(a.body ?? {});
    let sent = false;
    return { ok: a.status < 400, status: a.status, headers: { get: (n: string) => a.headers?.[n] ?? null }, json: async () => JSON.parse(text),
      body: { getReader: () => ({ read: async () => sent ? { done: true } : (sent = true, { done: false, value: new TextEncoder().encode(text) }) }) } };
  };
  runInContext(script, createContext({ document: { getElementById: byId, createElement: () => element(), querySelectorAll: () => [] }, fetch, location, URL, TextDecoder, JSON, encodeURIComponent, console,
    history: { replaceState: (_s: any, _t: any, to: any) => { location.href = String(new URL(String(to), location.href)); } } }));
  return { byId, asked, location, made, settle: () => new Promise((r) => setTimeout(r, 5)) };
}
const scriptOf = (html: string) => /<script nonce="[^"]+">([\s\S]*)<\/script>/.exec(html)![1]!;
const link = (e: any) => e.kids.find((k: any) => typeof k === "object" && k.href !== undefined);

test("[J-266#1] a conversation's link opens it with its messages, as text and never as markup, and its draft", async () => {
  const r = await world()(page(GAME, ID));
  assert.equal(r.status, 200);
  assert.match(r.body, /<p class="you">I want &#60;img src=x[^<]*a tone<\/p><p class="agent">Which pitch\?\nSay it\.<\/p>/);
  assert.ok(!r.body.includes("<img"));
  assert.ok(r.body.includes(`data-draft="${ID}"`));
  assert.match(r.body, /Start a new conversation/);
  const b = browser(scriptOf(r.body), { draft: ID, answers: () => ({ status: 200, body: { id: ID, sha256: "a".repeat(64), path: "outcomes/a.md", diff: "+# A" } }) });
  await b.settle();
  assert.deepEqual(b.asked.map((a) => a.url), [`/draft?id=${ID}`]);
  assert.deepEqual([b.byId("diff").textContent, b.byId("draft").hidden], ["+# A", false]);
});

test("[J-266#2] a link to another project's conversation, or to none, shows none of it and says so", async () => {
  const get = world();
  for (const path of [page(OTHER, ID), page(GAME, NONE), page(GAME, "spend#2026-12-31")]) {
    const r = await get(path);
    assert.equal(r.status, 200, path);
    assert.match(r.body, /no such conversation in this project/i, path);
    assert.ok(!r.body.includes("Which pitch?") && !r.body.includes("data-draft="), path);
  }
  const plain = await get(`/?project=${encodeURIComponent(GAME)}`);
  assert.ok(!/no such conversation/i.test(plain.body) && !plain.body.includes("data-draft="));
  assert.equal((await get(page(GAME, ID), [])).status, 401);
  assert.ok(!(await get(page(GAME, ID), [])).body.includes("Which pitch?"), "signed out, nothing of it is shown");
});

test("[J-266#3] the first message puts the conversation in the page's address, and choosing another project takes it out", async () => {
  const html = (await world()(`/?project=${encodeURIComponent(GAME)}`)).body;
  const b = browser(scriptOf(html), { answers: (url) => url === "/chat" ? { status: 200, body: "Hello", headers: { "x-draft-id": ID } } : { status: 404 } });
  b.byId("text").value = "a tone";
  await b.byId("chat").on.submit({ preventDefault() {} });
  const at = new URL(b.location.href).searchParams;
  assert.deepEqual([at.get("draft"), at.get("project")], [ID, GAME]);
  b.byId("project").on.change({ target: { value: OTHER } });
  const to = new URL(b.location.href).searchParams;
  assert.deepEqual([to.get("draft"), to.get("project")], [null, OTHER]);
});

test("[J-266#4] when the sign-in has ended, the page says so with a link to sign in again, and keeps what was typed", async () => {
  const html = (await world()(page(GAME, ID))).body;
  let out = false;
  const b = browser(scriptOf(html), { draft: ID, answers: (url) => out ? { status: 401, body: "<!doctype html>Sign in" } : { status: 200, body: { id: ID, sha256: "a".repeat(64), path: "outcomes/a.md", diff: "+# A" } } });
  await b.settle();
  out = true;
  await b.byId("approve").on.click();
  const result = b.byId("result");
  assert.match(result.textContent, /sign-in has ended/i);
  assert.ok(!/no words for|401/.test(result.textContent));
  assert.deepEqual([link(result).href, link(result).target], ["/signin", "_blank"]);
  assert.equal(b.byId("approve").disabled, false);
  b.byId("text").value = "my long answer";
  await b.byId("chat").on.submit({ preventDefault() {} });
  assert.equal(b.byId("text").value, "my long answer");
  const last = b.byId("log").kids.at(-1);
  assert.match(last.textContent, /sign-in has ended/i);
  assert.ok(!last.textContent.includes("doctype"));
  assert.equal(link(last).href, "/signin");
  // pusher checks the session again, and its refusal reads the same.
  const p = browser(scriptOf(html), { draft: ID, answers: (url) => url === "/approve" ? { status: 409, body: { ok: false, reason: "no_valid_session" } } : { status: 200, body: { id: ID, sha256: "a".repeat(64), path: "outcomes/a.md", diff: "+" } } });
  await p.settle();
  await p.byId("approve").on.click();
  assert.equal(link(p.byId("result")).href, "/signin");
});

test("[J-266#5] the manager's answers and a new project say the same when the sign-in has ended", async () => {
  const get = world();
  const html = (await get(`/?project=${encodeURIComponent(GAME)}&view=new`)).body;
  const b = browser(scriptOf(html), { answers: () => ({ status: 401, body: "<!doctype html>" }) });
  await b.byId("start").on.submit({ preventDefault() {} });
  assert.match(b.byId("started").textContent, /sign-in has ended/i);
  assert.equal(link(b.byId("started")).href, "/signin");
  assert.equal(MAILBOX_SCRIPT.split("res.status === 401").length - 1, MAILBOX_SCRIPT.split("await fetch(").length - 1, "each request the mailbox makes");
});

test("[J-266#6] signing in from a conversation's link comes back to it, and to no address but the console's own", async () => {
  const get = world();
  const door = await get(page(GAME, ID), []);
  const href = /href="(\/signin[^"]*)"/.exec(door.body)![1]!.replaceAll("&#38;", "&");
  assert.deepEqual([...new URLSearchParams(href.split("?")[1])], [["project", GAME], ["draft", ID]]);
  const back = async (path: string) => {
    const s = await get(path, []);
    const jar = s.cookies.map((c) => c.split(";")[0]!);
    for (const c of s.cookies) assert.match(c, /HttpOnly; Secure; SameSite=Lax/);
    const state = new URL(s.headers.location).searchParams.get("state")!;
    assert.ok(jar.some((c) => c.startsWith(`${STATE_COOKIE_NAME}=`)));
    const r = await get(`/callback?${new URLSearchParams({ code: "x", state })}`, jar);
    assert.equal(r.status, 200);
    return { to: /content="0; url=([^"]*)"/.exec(r.body)![1]!.replaceAll("&#38;", "&"), cookies: r.cookies };
  };
  const there = await back(href);
  assert.equal(there.to, page(GAME, ID));
  assert.ok(there.cookies.filter((c) => c.includes("Max-Age=0")).length >= 2, "the way back is used once");
  for (const bad of ["/signin", "/signin?to=https://evil.example/", `/signin?project=${encodeURIComponent('//evil.example/"><script>')}&draft=x`, "/signin?draft=%0d%0aSet-Cookie:x"]) assert.equal((await back(bad)).to, "/", bad);
});
