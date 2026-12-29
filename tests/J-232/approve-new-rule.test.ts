// J-232 (ADR-0042, ADR-0049): the outcome owner approves, in the console, a new rule that takes the place of an old one.
//   src/planning/replacements.ts     openReplacements(store): asked once its job is reviewed and no challenge on it is open
//   src/console/mailbox.ts           an entry of kind "replacement", whose one answer is "replace"
//   src/console/mailbox-page.ts      renderYours(mailbox, project): the outcome owner's own questions
//   src/console/answer.ts            enterprise/replacements.json, parseReplacements
//   src/gate/replace-criterion.ts    applyReplacements(app, text, log, records?)
// No network. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseProductJobs, PRODUCT_CHECKS, productStore } from "../../src/build-job/product-jobs.ts";
import { ANSWER_BRANCH, answerChange, isOneAnswer, parseReplacements, questionOf, withAnswer } from "../../src/console/answer.ts";
import { readMailbox, tellOwner, type Entry } from "../../src/console/mailbox.ts";
import { MAILBOX_SCRIPT, renderMailbox, renderYours } from "../../src/console/mailbox-page.ts";
import { managerNow, ownerNow } from "../../src/console/now.ts";
import { frontierJobs } from "../../src/coordinator/frontier.ts";
import { applyReplacements } from "../../src/gate/replace-criterion.ts";
import { replacedCriteria } from "../../src/planning/criteria.ts";
import { openReplacements } from "../../src/planning/replacements.ts";
import { GRAPH, PRD, PRD_PATH } from "../J-103/tictactoe.ts";

const GAME = "acme/game", NOW = new Date("2026-12-30T12:00:00Z"), LINE = "- A single visible button starts a new game from the initial empty-board state";
const prd = (words = "A big button starts a new game") => PRD.replace(LINE, `- ${words} [subject: new game; replaces J-4#1]`);
const REVIEW = { id: "r1", graph: "exploration" as const, kind: "review", title: "review of J-6", status: "open" as const, payload: { jobs: ["J-6"], at: "2026-12-29T01:00:00.000Z" } };
async function world(o: { words?: string; reviewed?: boolean } = {}) {
  const store = await productStore(parseProductJobs(GRAPH, (p) => (p === PRD_PATH ? prd(o.words) : undefined)));
  if (o.reviewed !== false) await store.addNode(REVIEW as any);
  return store;
}
const box = (o: { reviewed?: boolean } = {}) => readMailbox({
  list: async () => [GAME], budgets: async () => [{ product: GAME, monthlyUsd: 10, from: "2026-12", approvedBy: "owner", reason: "r", on: "2026-12-01" }],
  rules: async () => ({ mandates: [], owners: new Map(), waivers: [] }),
  open: () => ({ status: { stateFile: async (f: string) => (f === "nodes.jsonl" && o.reviewed !== false ? JSON.stringify({ op: "node", node: REVIEW }) + "\n" : ""), actionsRuns: async () => [], hasTests: async () => false,
    productFile: async (p: string) => (p === "graph.md" ? GRAPH : p === PRD_PATH ? prd() : undefined) } }) as any,
  failed: (e) => { throw e; },
}, NOW);
const asked = async () => { const e = (await box()).entries.filter((x) => x.kind === "replacement"); assert.equal(e.length, 1); return e[0]!; };
const change = (e: Entry) => { const c = answerChange(questionOf(e), { answer: "replace" }, NOW); assert.ok(c.ok); return c; };

test("a new rule that would replace an old one is asked with the words of both, once its plan is reviewed", async () => {
  const e = await asked();
  assert.deepEqual([e.subject, e.answers], ["J-6#1", ["replace"]]);
  const words = e.evidence.map((x) => x.text).join("\n");
  assert.match(words, /New rule: A big button starts a new game/);
  assert.match(words, /Old rule, J-4#1: \S+/);
  assert.ok(e.evidence.every((x) => x.by === "ai"));
  assert.match(e.blocked, /J-6 is not built until you say yes/);
  assert.deepEqual((await box({ reviewed: false })).entries, [], "a plan not reviewed yet may still change");
  const store = await world();
  await store.addNode({ id: "c1", graph: "exploration", kind: "finding", title: "t", status: "open", payload: { challenge: "criteria", missing: "m", why: "w", jobId: "J-6" } } as any);
  await store.addEdge({ src: "c1", dst: "J-6", kind: "challenges" });
  assert.deepEqual(await openReplacements(store), [], "nor is one with a challenge open");
});

test("it is the outcome owner's question, and the manager is told where it is answered", async () => {
  const m = await box(), e = await asked();
  const yours = renderYours(m, GAME);
  assert.ok(yours.includes(`data-entry="${e.id}"`));
  assert.match(yours, /<section id="yours">/);
  assert.equal(renderYours(m, "acme/other"), "");
  assert.ok(!renderMailbox(m).includes(e.id));
  const manager = managerNow(m);
  assert.match(manager, /data-tone="need".*1 question for the outcome owner/s);
  assert.match(manager, /view=owner&#38;project=acme%2Fgame#yours/);
  const status = { jobs: [{ id: "J-6", proven: false }] } as any;
  assert.match(ownerNow({ repository: GAME, status, results: null, mailbox: m }), /data-tone="need".*href="#yours"/s);
  const sent: string[] = [];
  await tellOwner({ mailbox: m, told: { read: async () => ({ keys: [], version: 1 }), write: async () => true }, send: async (_, t) => { sent.push(t); }, url: "https://console.example/", log: () => {} });
  assert.match(sent[0]!, /https:\/\/console\.example\/\?view=owner&project=acme%2Fgame/);
  assert.ok(!sent[0]!.includes("big button"), "nothing of the evidence is in the email");
});

test("one press shows the exact change: there is nothing to fill in", async () => {
  const yours = renderYours(await box(), GAME);
  assert.match(yours, /<form data-answer="replace"><button type="submit">Approve the new rule<\/button><\/form>/);
  assert.match(yours, /<button type="button">Confirm<\/button>/);
  assert.match(MAILBOX_SCRIPT, /querySelectorAll\("\[data-entry\]"\)/);
  assert.match(readFileSync(new URL("../../src/console/front.ts", import.meta.url), "utf8"), /asks \? MAILBOX_SCRIPT/);
});

test("the yes is one entry in the owner's file, and the gate merges nothing else", async () => {
  const c = change(await asked()), after = withAnswer(undefined, c, NOW)!;
  assert.equal(c.path, "enterprise/replacements.json");
  assert.deepEqual(parseReplacements(after), [c.entry]);
  assert.ok(ANSWER_BRANCH.test(`answer/replacements-${"a".repeat(32)}`));
  const o = { factoryRepository: "acme/factory", owners: new Map<string, string>(), now: NOW };
  assert.equal(isOneAnswer("replacements", undefined, after, o), true);
  assert.equal(isOneAnswer("replacements", undefined, after.replace("J-6#1", "J-6"), o), false);
  assert.equal(isOneAnswer("replacements", undefined, JSON.stringify([c.entry, c.entry], null, 2) + "\n", o), false);
  assert.equal(withAnswer(after, c, NOW), undefined, "it is said once");
});

test("the gate records the yes only while both rules read as they did", async () => {
  const text = withAnswer(undefined, change(await asked()), NOW)!;
  const app = { factoryRepository: "acme/factory", now: () => NOW } as any;
  const apply = (store: any) => applyReplacements(app, text, () => {}, { open: async () => ({}) as any, append: async (_: any, __: any, f: any) => ({ result: await f(store) }) } as any);
  const same = await world();
  for (const j of ["J-1", "J-2", "J-3", "J-4", "J-5"]) {
    const t = `tests/${j}/a.spec.ts`;
    await same.addNode({ id: t, graph: "exploration", kind: "test", title: t, payload: { job: j } });
    await same.addEdge({ src: t, dst: j, kind: "proves" });
    for (const checkType of PRODUCT_CHECKS) await same.recordEvidence({ testNode: t, checkType, passed: true, runAt: NOW, commit: "c".repeat(40), runLink: "https://github.com/o/p/actions/runs/1" });
  }
  assert.ok(!(await frontierJobs(same, PRODUCT_CHECKS, NOW)).includes("J-6"));
  assert.deepEqual(await apply(same), { done: ["J-6#1 in acme/game"], failed: [] });
  assert.deepEqual([...(await replacedCriteria(same as never))], ["J-4#1"]);
  assert.ok((await frontierJobs(same, PRODUCT_CHECKS, NOW)).includes("J-6"), "its job can be built");
  assert.deepEqual(await apply(same), { done: [], failed: [] }, "a second time does nothing");
  const other = await world({ words: "A small button starts a new game" });
  assert.deepEqual(await apply(other), { done: [], failed: [] });
  assert.deepEqual([...(await replacedCriteria(other as never))], []);
});
