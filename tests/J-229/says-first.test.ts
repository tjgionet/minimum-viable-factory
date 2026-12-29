// J-229 (ADR-0049, ADR-0014): the console says first whether the owner has anything to do, and whose words are whose.
//   src/console/now.ts    ownerNow, managerNow: the band at the top; canWait(entry); by("ai" | "code"): the two marks
//   src/console/style.ts  STYLE, STYLE_PATH: the one stylesheet, at /console.css, for a signed-in owner
//   evidence has by: "ai" where a model wrote it
// No network. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { frontApp } from "../../src/console/front.ts";
import { renderMailbox } from "../../src/console/mailbox-page.ts";
import type { Entry, Mailbox } from "../../src/console/mailbox.ts";
import { by, managerNow, ownerNow } from "../../src/console/now.ts";
import { renderResults } from "../../src/console/result.ts";
import { COOKIE_NAME, issueSession } from "../../src/console/session.ts";
import { STYLE, STYLE_PATH } from "../../src/console/style.ts";

const GAME = "acme/game", OTHER = "acme/other", KEY = "k".repeat(64), NOW = new Date("2026-12-29T12:00:00Z");
const entry = (kind: Entry["kind"], o: Partial<Entry> = {}): Entry => ({ id: "a".repeat(32), key: `${kind}:x`, kind, project: GAME, subject: "s", title: `the ${kind}`, blocked: "b", evidence: [{ text: "seen" }], answers: kind === "follow-up" ? ["accept", "dismiss"] : [], ...o });
const box = (entries: Entry[], o: Partial<Mailbox> = {}): Mailbox => ({ entries, unread: [], ...o });
const status = (...proven: boolean[]) => ({ jobs: proven.map((p, i) => ({ id: `J-${i}`, proven: p })) }) as any;
const tone = (html: string) => /<section id="now" data-tone="([a-z]+)"/.exec(html)?.[1];
const owner = (s: any, m?: Mailbox, results: any = null) => ownerNow({ repository: GAME, status: s, results, mailbox: m });

test("the outcome owner's band says whether the product needs them, is being built or is done", () => {
  const needs = owner(status(true, false), box([entry("job"), entry("follow-up"), entry("job", { project: OTHER })]));
  assert.equal(tone(needs), "need");
  assert.match(needs, /Game needs you.*1 decision is holding up its work.*1 of 2 parts/s);
  assert.match(needs, /href="[^"]*view=manager[^"]*#mailbox"/);
  const building = owner(status(true, false), box([entry("follow-up")]));
  assert.deepEqual([tone(building), /You have nothing to do/.test(building)], ["go", true], "a suggestion holds nothing up");
  assert.match(building, /<progress max="2" value="1">/);
  const done = owner(status(true), box([]), { outcomes: [{ result: { preview: "https://acme.github.io/game/" } }] });
  assert.equal(tone(done), "done");
  assert.match(done, /<a href="https:\/\/acme\.github\.io\/game\/"[^>]*>Open Game</);
  assert.equal(tone(owner(status())), "quiet");
  assert.equal(tone(owner(null)), "quiet");
  const stopped = owner(status(false), box([], { controls: [entry("runs", { answers: ["start"] })] }));
  assert.match(stopped, /Game is stopped.*#runs/s);
});

test("the manager's band counts only the decisions that work waits for", () => {
  const two = managerNow(box([entry("budget"), entry("job", { project: OTHER }), entry("follow-up")]));
  assert.equal(tone(two), "need");
  assert.match(two, /2 decisions need you.*Game and Other.*1 suggestion can wait/s);
  const none = managerNow(box([entry("follow-up")]));
  assert.deepEqual([tone(none), /Nothing needs you/.test(none)], ["done", true]);
  assert.equal(tone(managerNow(box([], { unread: [GAME] }))), "quiet", "what could not be read is never called done");
  assert.equal(tone(managerNow(undefined)), "quiet");
});

test("what work waits for comes before runs and money, and what can wait comes last", () => {
  const html = renderMailbox(box([entry("follow-up"), entry("budget")], { controls: [entry("runs", { answers: ["stop"] })] }), "<b>money</b>");
  const at = ['data-kind="budget"', '<section id="runs">', "<b>money</b>", '<section id="later">', 'data-kind="follow-up"'].map((x) => html.indexOf(x));
  assert.ok(at.every((x) => x > 0));
  assert.deepEqual([...at].sort((a, b) => a - b), at);
  const finding = { job: "J-1", id: "b".repeat(32), text: "t", suggested: "s", title: "T" };
  const tip = renderMailbox(box([], { together: [{ project: GAME, findings: [{ ...finding, kind: "advice" }] }] }));
  assert.ok(tip.indexOf("data-together") > tip.indexOf('<section id="later">'), "advice holds nothing up");
  assert.ok(!tip.includes("Needs your answer"));
  assert.match(renderMailbox(box([], { together: [{ project: GAME, findings: [{ ...finding, kind: "challenge" }] }] })), /Needs your answer/);
});

test("a model's words and what code checked have different marks, and neither is on the other's", () => {
  assert.notEqual(by("ai"), by("code"));
  const mixed = renderMailbox(box([entry("job", { evidence: [{ text: "Challenge: x", by: "ai" }, { text: "refused" }] })]));
  assert.match(mixed, /<li data-by="ai"><span class="by" data-by="ai">AI wrote this<\/span>Challenge: x/);
  assert.ok(!mixed.includes(by("code")) && mixed.includes("<li>refused"));
  const facts = renderMailbox(box([entry("budget")]));
  assert.ok(facts.includes(by("code")) && !facts.includes(by("ai")));
  for (const who of ["ai", "code"]) assert.ok(STYLE.includes(`.by[data-by=${who}]`), who);
  const outcome = { outcome: "outcomes/a.md", title: "A", prds: ["PRD-001"], reason: "not_proven", delivered: false, result: null, jobs: [{ id: "J-1", title: "one", proven: true }, { id: "J-2", title: "two", proven: false }] };
  assert.ok(renderResults({ repository: GAME, outcomes: [outcome] } as any).includes(by("code")));
});

test("what is being built is shown before the last thing done, and older ones are folded", () => {
  const done = (n: number) => ({ outcome: `outcomes/v${n}.md`, title: `v${n}`, prds: [], reason: null, delivered: true, jobs: [], result: { summary: ["a line"], changes: [], release: null, preview: null } });
  const html = renderResults({ repository: GAME, outcomes: [done(1), done(2), { ...done(3), delivered: false, result: null, reason: "not_proven" }] } as any);
  assert.deepEqual([...html.matchAll(/data-outcome="outcomes\/(v\d)\.md"/g)].map((m) => m[1]), ["v3", "v2", "v1"]);
  assert.ok(html.indexOf("1 earlier") < html.indexOf("outcomes/v1.md") && html.indexOf("1 earlier") > html.indexOf("outcomes/v2.md"));
});

test("the pages take their one stylesheet from their own address, and only a signed-in owner gets it", async () => {
  const handle = frontApp({
    config: { ownerId: 1, clientId: "c", repository: "acme/factory", modelId: "m" }, secrets: async () => ({ signingKey: KEY, clientSecret: "s" }),
    drafts: {}, states: {}, model: () => {}, github: () => {}, now: () => NOW, newId: () => "x", log: () => {},
  } as any);
  const get = async (path: string, signedIn = true) => {
    let head: any; let body = "";
    await handle({ rawPath: path.split("?")[0], rawQueryString: path.split("?")[1] ?? "", cookies: signedIn ? [`${COOKIE_NAME}=${issueSession(KEY, 1, NOW)}`] : [], headers: {}, requestContext: { http: { method: "GET", path } } } as any,
      ((h: any) => { head = h; return { write: (c: string) => { body += c; }, end: () => {} }; }) as any);
    return { status: head.statusCode, headers: head.headers, body };
  };
  const page = await get("/");
  assert.ok(page.body.includes(`<link rel="stylesheet" href="${STYLE_PATH}">`));
  assert.match(page.headers["content-security-policy"], /style-src 'self';/);
  assert.doesNotMatch(page.body, /\sstyle=|<style/);
  assert.equal((page.body.match(/<script\b/g) ?? []).length, 1);
  const css = await get(STYLE_PATH);
  assert.deepEqual([css.status, css.headers["content-type"], css.body], [200, "text/css; charset=utf-8", STYLE]);
  assert.equal((await get(STYLE_PATH, false)).status, 401);
  assert.doesNotMatch(STYLE, /url\(|@import/, "it loads nothing from anywhere");
});
