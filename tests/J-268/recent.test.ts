// J-268 (ADR-0021, ADR-0049): the console lists a project's recent conversations, so the owner opens one without its ID.
//   recentConversations({ ddb, db, table })   the list, one item for each project in the drafts table: list(project), note(project, entry)
//   FrontDeps.recent                          that list; without it the page has none
// The page's script is run here on a stand-in for the browser. No network. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createContext, runInContext } from "node:vm";
import { frontApp } from "../../src/console/front.ts";
import { recentConversations } from "../../src/console/recent.ts";
import { COOKIE_NAME, issueSession } from "../../src/console/session.ts";

const KEY = "k".repeat(64), NOW = new Date("2027-01-02T12:00:00Z"), GAME = "acme/game", OTHER = "acme/other";
const id = (n: number) => `3f2b8c1e-9a4d-4e2f-8b6a-${String(n).padStart(12, "0")}`;
const NEW = id(99);

/** The drafts table as far as the list uses it: one item read, or one field of it set in one write. */
function table() {
  const items = new Map<string, Record<string, any>>(), sent: { kind: string; input: any }[] = [];
  const command = (kind: string) => class { input: any; kind = kind; constructor(input: any) { this.input = input; } };
  const db = { async send(c: any) {
    sent.push({ kind: c.kind, input: c.input }); const key = c.input.Key.id.S as string;
    if (c.kind === "get") return { Item: items.get(key) };
    const set = /^SET (#\w+) = (:\w+)$/.exec(c.input.UpdateExpression); assert.ok(set, c.input.UpdateExpression);
    items.set(key, { id: { S: key }, ...items.get(key), [c.input.ExpressionAttributeNames[set[1]!]]: c.input.ExpressionAttributeValues[set[2]!] });
    return {};
  } };
  return { items, sent, recent: recentConversations({ ddb: { GetItemCommand: command("get"), UpdateItemCommand: command("update") }, db, table: "t" }) };
}
const at = (day: number) => new Date(Date.UTC(2026, 11, day, 12)).toISOString();

function world(o: { drafts?: Record<string, any>; recent?: any } = {}) {
  const drafts: Record<string, any> = o.drafts ?? {}, logs: string[] = [], recent = "recent" in o ? o.recent : table().recent;
  const source: any = new Proxy({}, { get: () => async () => { throw new Error("no records"); } });
  const model = async function* () { yield { contentBlockDelta: { contentBlockIndex: 0, delta: { text: "Hello" } } }; yield { messageStop: { stopReason: "end_turn" } }; };
  const handle = frontApp({
    config: { ownerId: 1, clientId: "c", repository: "acme/factory", modelId: "m" }, secrets: async () => ({ signingKey: KEY, clientSecret: "s" }),
    drafts: { get: async (i: string) => drafts[i], put: async (d: any) => { drafts[d.id] = structuredClone(d); } }, states: { consume: async () => true }, model,
    github: () => ({}), now: () => NOW, newId: () => NEW, log: (l: string) => logs.push(l), status: { source, repository: GAME, requiredChecks: ["integration"] },
    projects: { list: async () => [GAME, OTHER], open: () => ({ status: source, results: source }), budgets: async () => [] }, ...(recent === undefined ? {} : { recent }),
  } as any);
  const call = async (method: string, path: string, body?: unknown) => {
    let head: any, text = ""; const [rawPath, rawQueryString = ""] = path.split("?");
    await handle({ rawPath, rawQueryString, cookies: [`${COOKIE_NAME}=${issueSession(KEY, 1, NOW)}`], headers: { "content-type": "application/json" }, queryStringParameters: Object.fromEntries(new URLSearchParams(rawQueryString)), requestContext: { http: { method, path: rawPath } }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) } as any,
      ((h: any) => { head = h; return { write: (c: string) => { text += c; }, end: () => {} }; }) as any);
    return { status: head.statusCode as number, body: text };
  };
  return { drafts, logs, recent, call, page: (project = GAME, draft?: string, more = {}) => call("GET", `/?${new URLSearchParams({ project, ...(draft === undefined ? {} : { draft }), ...more })}`) };
}
const select = (html: string) => /<select id="conversation">([\s\S]*?)<\/select>/.exec(html)?.[1];
const options = (html: string) => [...(select(html) ?? "").matchAll(/<option value="([^"]*)"([^>]*)>([^<]*)<\/option>/g)].map((m) => ({ value: m[1]!, chosen: / selected/.test(m[2]!), text: m[3]! }));
const draft = (n: number, project: string, said: string, content?: string) => ({ id: id(n), project, ...(content === undefined ? {} : { path: "outcomes/a.md", content }), updatedAt: at(n), conversation: [{ role: "user", text: said }, { role: "assistant", text: "Which?" }] });

test("[J-268#1] a project's conversations are offered newest first, by name and as text, with the open one chosen", async () => {
  const t = table();
  for (const n of [2, 9, 5]) await t.recent.note(GAME, { id: id(n), title: n === 5 ? "<b>Bold</b>" : `Talk ${n}`, at: at(n) });
  await t.recent.note(OTHER, { id: id(7), title: "Secret", at: at(7) });
  const w = world({ recent: t.recent, drafts: { [id(9)]: draft(9, GAME, "nine") } });
  const plain = (await w.page()).body, got = options(plain);
  assert.deepEqual(got.map((o) => o.value), ["", id(9), id(5), id(2)]);
  assert.match(got[0]!.text, /new conversation/i); assert.equal(got[0]!.chosen, true);
  assert.match(got[1]!.text, /^Talk 9\b/); assert.ok(!plain.includes("<b>Bold") && !plain.includes("Secret"));
  assert.deepEqual(options((await w.page(GAME, id(9))).body).filter((o) => o.chosen).map((o) => o.value), [id(9)]);
  assert.match((await w.page(GAME, undefined, { view: "manager" })).body, new RegExp(id(9)), "also from the manager's page");
  assert.deepEqual(options((await w.page(OTHER)).body).map((o) => o.value), ["", id(7)]);
});

test("[J-268#2] choosing a conversation opens it on the outcome owner's page, and the first choice starts a new one", async () => {
  const t = table(); await t.recent.note(GAME, { id: id(9), title: "Talk", at: at(9) });
  const html = (await world({ recent: t.recent }).page(GAME, undefined, { view: "manager" })).body, script = /<script nonce="[^"]+">([\s\S]*)<\/script>/.exec(html)![1]!;
  const ids: Record<string, any> = {}, location = { href: `https://console.example/?project=${encodeURIComponent(GAME)}&view=manager` };
  const element = (): any => { const on: Record<string, any> = {}; return { on, dataset: {}, options: [], value: "", append() {}, addEventListener: (n: string, f: any) => { on[n] = f; }, querySelector: element, querySelectorAll: () => [] }; };
  runInContext(script, createContext({ document: { getElementById: (i: string) => ids[i] ??= element(), createElement: element, querySelectorAll: () => [] }, location, URL, Date, JSON, history: {}, fetch: async () => ({ ok: false }) }));
  const choose = (value: string) => { ids["conversation"].on.change({ target: { value } }); return Object.fromEntries(new URL(location.href).searchParams); };
  assert.deepEqual(choose(id(9)), { project: GAME, draft: id(9) });
  assert.deepEqual(choose(""), { project: GAME });
});

test("[J-268#3] a message puts its conversation in the list, named by its first words, then by its outcome, and moves it to the top", async () => {
  const t = table(); await t.recent.note(GAME, { id: id(1), title: "Older", at: at(1) });
  const w = world({ recent: t.recent, drafts: { [id(3)]: draft(3, GAME, "please change it", "# Better Game\n\nPersonas: x\n") } });
  const long = `I want a game ${"that goes on ".repeat(20)}`;
  assert.equal((await w.call("POST", "/chat", { text: long, project: GAME })).status, 200);
  let list = await t.recent.list(GAME); assert.deepEqual(list.map((r) => r.id), [NEW, id(1)]);
  assert.ok(list[0]!.title.startsWith("I want a game") && list[0]!.title.length <= 61, list[0]!.title); assert.equal(list[0]!.at, NOW.toISOString());
  await w.call("POST", "/chat", { text: "again", project: GAME, draftId: id(3) });
  list = await t.recent.list(GAME); assert.equal(list.length, 3); assert.equal(list.find((r) => r.id === id(3))!.title, "Better Game");
  assert.deepEqual(await t.recent.list(OTHER), []);
});

test("[J-268#4] opening a conversation that is not in the list puts it there, and another project's never", async () => {
  const t = table(), w = world({ recent: t.recent, drafts: { [id(4)]: draft(4, GAME, "An old talk") } });
  await w.page(OTHER, id(4)); assert.deepEqual([await t.recent.list(OTHER), await t.recent.list(GAME)], [[], []]);
  assert.deepEqual(options((await w.page(GAME, id(4))).body).map((o) => [o.value, o.chosen]), [["", false], [id(4), true]]);
  assert.deepEqual(await t.recent.list(GAME), [{ id: id(4), title: "An old talk", at: at(4) }], "with the time it was last used, not now");
  const writes = t.sent.filter((s) => s.kind === "update").length; await w.page(GAME, id(4)); assert.equal(t.sent.filter((s) => s.kind === "update").length, writes, "once");
});

test("[J-268#5] a list that cannot be read or written stops neither the page nor the reply, and is logged without its words", async () => {
  const broken = { list: async () => { throw new Error("secret words"); }, note: async () => { throw new Error("secret words"); } };
  const w = world({ recent: broken, drafts: { [id(4)]: draft(4, GAME, "An old talk") } });
  const p = await w.page(GAME, id(4)); assert.equal(p.status, 200); assert.match(p.body, /An old talk/); assert.equal(select(p.body), undefined);
  const r = await w.call("POST", "/chat", { text: "hi", project: GAME }); assert.deepEqual([r.status, r.body], [200, "Hello"]); assert.ok(w.drafts[NEW]);
  assert.ok(w.logs.some((l) => l.includes("recent_failed"))); assert.ok(!w.logs.join().includes("secret words"));
  assert.equal(select((await world({ recent: undefined }).page()).body), undefined, "a console without the list has no empty menu");
});

test("[J-268#6] the list keeps each conversation in one write, apart from drafts, and offers the 20 newest", async () => {
  const t = table();
  await Promise.all(Array.from({ length: 25 }, (_, i) => t.recent.note(i % 2 ? GAME : GAME.toUpperCase(), { id: id(i + 1), title: `T${i + 1}`, at: at(i + 1) })));
  const list = await t.recent.list(GAME); assert.equal(list.length, 20); assert.equal(list[0]!.id, id(25)); assert.equal(list.at(-1)!.id, id(6));
  assert.equal(t.items.size, 1); assert.ok(![...t.items.keys()].some((k) => /^[0-9a-f]{8}-/.test(k)), "its key can never be taken for a conversation's");
  assert.deepEqual([...new Set(t.sent.map((s) => s.kind))].sort(), ["get", "update"]);
  const [key] = t.items.keys(); t.items.get(key!)!["c_bad"] = { S: "not JSON" }; t.items.get(key!)![`c_${id(50)}`] = { S: JSON.stringify({ title: 3 }) };
  assert.equal((await t.recent.list(GAME)).length, 20, "an entry that is not whole is left out");
});
