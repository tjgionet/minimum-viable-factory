// J-247 (ADR-0058, ADR-0029): a new project starts with something to use. The failure that led to it: Pong's rules were locked
// before its owner had played anything, and three versions later the owner preferred the trial
// (https://github.com/tjgionet/minimum-viable-factory/pull/652).
//   src/outcomes/promises.ts   startOf(text), startProblem(file, text)
//   In an outcome:  ## Promises
//                   Starts from: a version the owner liked: <which one, and when they said so>
//                            or: tests first: <what a mistake would cost, and what the owner tried>
//                            or: the product as it is: <what the owner tried, or why nothing had to be>
//   promised: true asks for it in chat(), pusherApp(), decideOutcomePr(), proposeForOutcome() and nextStep(); refused "not_promised"
// No network. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { chat } from "../../src/console/chat.ts";
import { pusherApp } from "../../src/console/pusher.ts";
import { issueSession } from "../../src/console/session.ts";
import { APPROVE_SAYS } from "../../src/console/version.ts";
import { nextStep } from "../../src/coordinator/next-step.ts";
import { decideOutcomePr } from "../../src/gate/outcome-merge.ts";
import { startOf, startProblem } from "../../src/outcomes/promises.ts";
import { proposeForOutcome } from "../../src/product-owner/propose-run.ts";
import { MemoryGraphStore } from "../../src/store/memory.ts";

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
const MAPPED = "# Pong\n\nPersonas: a child\nRepository: acme/game\n\nA ball game.\n\n## Done when\n- A game nobody plays is lost\n" +
  "\n## Map\n- Ball angle: random for a return\n\n## Settled\n- Nobody had to play. Decided: returns are at a random angle.\nTrial: the owner played it on 2026-12-30\n";
const from = (start: string) => `${MAPPED}\n## Promises\nStarts from: ${start}\n- 1: I want my child to play it, not watch it\n`;
const LIKED = from("a version the owner liked: the trial of 2026-12-30, \"no negative feedback at all\"");
const RISKY = from("tests first: a mistake would show one family's health data to another; the owner tried a version with made-up data");
const AS_IS = from("the product as it is: nothing in this change has to be felt");
const FILE = "outcomes/pong-play.md";

test("[J-247#1] an outcome says what the product starts from, in one of three ways", () => {
  assert.equal(startOf(LIKED), "liked");
  assert.equal(startOf(RISKY), "tests-first");
  assert.equal(startOf(AS_IS), "as-it-is");
  for (const t of [LIKED, RISKY, AS_IS]) assert.equal(startProblem(FILE, t), undefined);
  const no: [string, RegExp][] = [
    [MAPPED, /Starts from/], [from(""), /Starts from/], [from("a version the owner liked"), /which/], [from("a version the owner liked:  "), /which/],
    [from("tests first:"), /cost/], [from("the product as it is:"), /tried/], [from("somewhere else: a page"), /Starts from/],
    [`${MAPPED}\nStarts from: a version the owner liked: the trial\n`, /Starts from/],
  ];
  for (const [text, why] of no) { assert.match(startProblem(FILE, text) ?? "nothing", why); assert.equal(startOf(text), undefined); }
  // What was approved before this was asked for stays as it is; its next version is asked.
  for (const f of ["tic-tac-toe-v8.md", "pong-game-v4.md"]) assert.equal(startProblem(`outcomes/${f}`, read(`outcomes/${f}`)), undefined);
  assert.match(startProblem("outcomes/pong-game-v5.md", MAPPED)!, /Starts from/);
  for (const f of readdirSync(new URL("../../outcomes/", import.meta.url)).filter((x) => x.endsWith(".md"))) assert.equal(startProblem(`outcomes/${f}`, read(`outcomes/${f}`)), undefined, f);
});

async function talk(content: string) {
  let system = "", told = "", n = 0;
  const model = (input: any) => {
    system = input.system.map((s: any) => s.text).join("");
    told = JSON.stringify(input.messages.at(-1));
    const first = n++ === 0;
    return (async function* () {
      if (!first) { yield { messageStop: { stopReason: "end_turn" } }; return; }
      yield { contentBlockStart: { contentBlockIndex: 0, start: { toolUse: { toolUseId: "t", name: "write_draft" } } } };
      yield { contentBlockDelta: { contentBlockIndex: 0, delta: { toolUse: { input: JSON.stringify({ path: "outcomes/pong.md", content }) } } } };
      yield { messageStop: { stopReason: "tool_use" } };
    })();
  };
  await chat({ text: "Pong", promised: true, drafts: { get: async () => undefined, put: async () => {} }, model, modelId: "m", write: () => {}, now: new Date("2026-12-30T12:00:00Z"), newId: () => "d", log: () => {} });
  return { system, told };
}

test("[J-247#2] the conversation asks who, how it should feel, what must never happen and what a mistake costs, before it writes a line", async () => {
  const { system, told } = await talk(MAPPED);
  for (const part of [/who it is for/i, /how it should feel/i, /must never happen/i, /what a mistake would cost/i, /before you write a Done when line/i, /a version to use/i, /switch/i,
    /## Promises/, /Starts from: a version the owner liked:/, /Starts from: tests first:/, /Starts from: the product as it is:/, /only .{0,40}what the owner said/i]) assert.match(system, part);
  assert.match(told, /cannot be approved yet/);
  assert.match(told, /Starts from/);
  assert.doesNotMatch((await talk(LIKED)).told, /cannot be approved/);
});

const KEY = "k".repeat(16) + "0123456789abcdefghijklmnopqrstuv", OWNER = 14298783, T0 = new Date("2026-12-30T12:00:00Z");
const ID = "3f2b8c1e-9a4d-4e2f-8b6a-1c2d3e4f5a6b", FACTORY = "acme/factory";
async function approve(content: string) {
  const put: string[] = [];
  const github: any = { mainSha: async () => "a".repeat(40), fileExists: async () => false, createBranch: async () => {}, putFile: async (_: string, p: string) => { put.push(p); }, openPr: async () => "https://github.com/acme/factory/pull/1", readMain: async () => undefined };
  const handle = pusherApp({ signingKey: async () => KEY, ownerId: OWNER, repository: FACTORY, drafts: { get: async () => ({ id: ID, path: "outcomes/pong.md", content }) }, github: async () => github, projects: async () => github, mapped: true, promised: true, now: () => T0, log: () => {} });
  return { r: await handle({ session: issueSession(KEY, OWNER, T0), draftId: ID, sha256: createHash("sha256").update(content).digest("hex") }), put };
}

test("[J-247#3] an outcome that does not say what it starts from is not approved, merged or planned", async () => {
  const no = await approve(MAPPED);
  assert.deepEqual([no.r, no.put], [{ ok: false, reason: "not_promised" }, []]);
  assert.match(APPROVE_SAYS["not_promised"]!, /Ask the product owner/);
  assert.equal((await approve(LIKED)).r.ok, true);

  const APP = "console[bot]", head = "c".repeat(40);
  const decide = (content: string) => decideOutcomePr({
    pull: { number: 1, user: { login: APP }, head: { ref: `outcome/${ID}`, sha: head, repo: { full_name: FACTORY } }, base: { ref: "main" } },
    files: [{ filename: "outcomes/pong.md", status: "added" }], commits: [{ sha: head, author: { login: APP }, committer: { login: "web-flow" }, commit: { verification: { verified: true } } }],
    content, checks: [{ name: "test", status: "completed", conclusion: "success" }],
  }, { appLogin: APP, repository: FACTORY, mapped: true, promised: true });
  assert.deepEqual([decide(MAPPED), decide(RISKY)], [{ merge: false, reason: "not_promised" }, { merge: true }]);

  const step = (text: string) => nextStep({ product: "acme/game", outcomes: [FILE], graph: undefined, prd: () => undefined, store: new MemoryGraphStore(), tested: async () => false, decided: [], now: T0, promised: true, approved: () => ({ text, at: T0.toISOString() }) });
  const none = await step(MAPPED);
  assert.ok("none" in none && /pong-play.*Starts from/s.test(none.none), JSON.stringify(none));
  assert.deepEqual(await step(RISKY), { step: "plan", outcome: FILE });
  let calls = 0;
  const r = await proposeForOutcome({ outcomeFile: FILE, readOutcome: () => MAPPED, factoryRepository: FACTORY, readGraph: async () => undefined, mapped: true, promised: true, model: async () => { calls++; throw new Error("no"); }, caps: { calls: 5, tokens: 1e6, deadline: new Date(T0.getTime() + 1e6) } as any, now: () => T0 });
  assert.deepEqual([r.ok, !r.ok && r.reason, calls], [false, "not_promised", 0]);
  for (const f of ["src/console/lambda-pusher.ts", "src/gate/outcome-merge-cli.ts", "src/product-owner/propose-cli.ts", "src/coordinator/next-step-cli.ts", "src/console/front.ts"]) assert.match(read(f), /promised: true/, f);
});
