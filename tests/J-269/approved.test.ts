// J-269 (ADR-0014, ADR-0049): an outcome that is approved already says so, links to its pull request, and cannot be approved twice.
//   GET /draft   adds approved: { url, pr: true } once its pull request was made, or { url, pr: false } when main has the text already
// The page's one script is run here on a stand-in for the browser. No network. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createContext, runInContext } from "node:vm";
import { frontApp } from "../../src/console/front.ts";
import { COOKIE_NAME, issueSession } from "../../src/console/session.ts";

const KEY = "k".repeat(64), NOW = new Date("2027-01-02T12:00:00Z"), GAME = "acme/game", ID = "3f2b8c1e-9a4d-4e2f-8b6a-1c2d3e4f5a6b", PR = "https://github.com/acme/factory/pull/7";
const sha = (s: string) => createHash("sha256").update(s).digest("hex"), outcome = (line: string) => `# Game\n\nPersonas: x\nRepository: ${GAME}\n\nText.\n\n## Done when\n- ${line}\n`;

function world(o: { main?: Record<string, string>; answer?: any; put?: () => Promise<void> } = {}) {
  const drafts: Record<string, any> = { [ID]: { id: ID, project: GAME, path: "outcomes/game.md", content: outcome("one"), updatedAt: NOW.toISOString(), conversation: [{ role: "user", text: "a game" }, { role: "assistant", text: "Saved." }] } };
  const asked: any[] = [], logs: string[] = [], source: any = new Proxy({}, { get: () => async () => { throw new Error("no records"); } });
  const handle = frontApp({
    config: { ownerId: 1, clientId: "c", repository: "acme/factory", modelId: "m" }, secrets: async () => ({ signingKey: KEY, clientSecret: "s" }),
    drafts: { get: async (id: string) => structuredClone(drafts[id]), put: o.put ?? (async (d: any) => { drafts[d.id] = structuredClone(d); }) }, states: { consume: async () => true }, model: () => {}, github: () => ({}), now: () => NOW, newId: () => ID, log: (l: string) => logs.push(l),
    approve: async (r: any) => { asked.push(r); return o.answer ?? { ok: true, pr: PR }; }, outcomes: async (path: string) => o.main?.[path],
    status: { source, repository: GAME, requiredChecks: ["integration"] }, projects: { list: async () => [GAME], open: () => ({ status: source, results: source }), budgets: async () => [] },
  } as any);
  const call = async (method: string, path: string, body?: unknown) => {
    let head: any, text = ""; const [rawPath, rawQueryString = ""] = path.split("?");
    await handle({ rawPath, rawQueryString, cookies: [`${COOKIE_NAME}=${issueSession(KEY, 1, NOW)}`], headers: { "content-type": "application/json" }, queryStringParameters: Object.fromEntries(new URLSearchParams(rawQueryString)), requestContext: { http: { method, path: rawPath } }, ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }) } as any,
      ((h: any) => { head = h; return { write: (c: string) => { text += c; }, end: () => {} }; }) as any);
    return { status: head.statusCode as number, body: text };
  };
  const draft = async () => JSON.parse((await call("GET", `/draft?id=${ID}`)).body);
  const approve = async () => { const d = await draft(); return call("POST", "/approve", { draftId: ID, sha256: d.sha256, path: d.path }); };
  /** The page as the owner has it after opening it: its button, and what stands beside it. */
  const open = async () => {
    const html = (await call("GET", `/?${new URLSearchParams({ project: GAME, draft: ID })}`)).body, script = /<script nonce="[^"]+">([\s\S]*)<\/script>/.exec(html)![1]!;
    const element = (): any => { const on: Record<string, any> = {}, kids: any[] = []; let text = ""; const e: any = { on, kids, dataset: {}, options: [], hidden: false, disabled: false, value: "",
      get textContent() { return text + kids.map((k) => typeof k === "string" ? k : k.textContent).join(""); }, set textContent(v: string) { text = v; kids.length = 0; }, append: (...k: any[]) => void kids.push(...k), addEventListener: (n: string, f: any) => { on[n] = f; }, querySelector: (q: string) => (e.sub ??= {})[q] ??= element(), querySelectorAll: () => [] }; return e; };
    const ids: Record<string, any> = {}, byId = (i: string) => ids[i] ??= element(); byId("chat").dataset = { repository: GAME, draft: ID }; byId("approve").textContent = "Approve";
    const fetch = async (url: string, init?: any) => { const r = await call(init?.method ?? "GET", url, init?.body); return { ok: r.status < 400, status: r.status, headers: { get: () => null }, json: async () => JSON.parse(r.body), body: { getReader: () => ({ read: async () => ({ done: true }) }) } }; };
    runInContext(script, createContext({ document: { getElementById: byId, createElement: element, querySelectorAll: () => [] }, fetch, location: { href: "https://console.example/" }, URL, TextDecoder, JSON, Date, encodeURIComponent, history: { replaceState() {} } }));
    const settle = () => new Promise((r) => setTimeout(r, 10)); await settle();
    const button = byId("approve"), result = byId("result");
    return { button, settle, press: async () => { await button.on.click(); await settle(); }, says: () => ({ button: button.textContent, off: button.disabled, link: result.kids.find((k: any) => typeof k === "object" && k.href !== undefined)?.href }) };
  };
  return { drafts, asked, logs, call, draft, approve, open };
}

test("[J-269#1] once approved the button says Approved, cannot be pressed, and its pull request is linked, also after a reload", async () => {
  const w = world(), page = await w.open();
  assert.deepEqual(page.says(), { button: "Approve", off: false, link: undefined });
  await page.press(); assert.deepEqual(page.says(), { button: "Approved", off: true, link: PR });
  assert.deepEqual((await w.open()).says(), { button: "Approved", off: true, link: PR });
  assert.deepEqual((await w.draft()).approved, { url: PR, pr: true }); assert.equal(w.asked.length, 1);
  assert.equal(w.drafts[ID].content, outcome("one")); assert.equal(w.drafts[ID].conversation.length, 2, "the conversation is as it was");
});

test("[J-269#2] a draft whose text has changed can be approved again, and one changed back says Approved", async () => {
  const w = world(); await w.approve();
  w.drafts[ID].content = outcome("two"); assert.equal((await w.draft()).approved, undefined);
  const page = await w.open(); assert.deepEqual(page.says(), { button: "Approve", off: false, link: undefined });
  w.drafts[ID].content = outcome("one"); assert.equal((await w.open()).says().button, "Approved");
});

test("[J-269#3] text that main has already, approved before this was kept, says so with a link to its file", async () => {
  const w = world({ main: { "outcomes/game.md": outcome("zero"), "outcomes/game-v2.md": outcome("one") } });
  assert.deepEqual((await w.draft()).approved, { url: "https://github.com/acme/factory/blob/main/outcomes/game-v2.md", pr: false });
  assert.deepEqual((await w.open()).says(), { button: "Approved", off: true, link: "https://github.com/acme/factory/blob/main/outcomes/game-v2.md" });
  assert.equal((await world({ main: { "outcomes/game.md": outcome("zero") } }).draft()).approved, undefined);
});

test("[J-269#4] a refused approval keeps nothing, and can be tried again", async () => {
  const w = world({ answer: { ok: false, reason: "already_open" } }), page = await w.open();
  await page.press(); assert.deepEqual(page.says(), { button: "Approve", off: false, link: undefined }); assert.equal((await w.draft()).approved, undefined);
});

test("[J-269#5] an approval that cannot be kept is still told as made, and what failed is logged without its words", async () => {
  const w = world({ put: async () => { throw new Error("secret words"); } }), r = await w.approve();
  assert.deepEqual([r.status, JSON.parse(r.body)], [200, { ok: true, pr: PR }]); assert.ok(w.logs.some((l) => l.includes("approved_failed"))); assert.ok(!w.logs.join().includes("secret words"));
});

test("[J-269#6] what is kept is the hash the owner sent, so text saved meanwhile is not taken for approved", async () => {
  const w = world(), d = await w.draft(); w.drafts[ID].content = outcome("newer");
  await w.call("POST", "/approve", { draftId: ID, sha256: d.sha256, path: d.path });
  assert.equal(w.drafts[ID].approved.sha256, sha(outcome("one"))); assert.equal((await w.draft()).approved, undefined);
});
