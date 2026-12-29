// J-239 (ADR-0055, ADR-0029): an outcome's rules are mapped, settled and tried before it is planned. The failure that led to it:
// Pong's rules were approved twice and built over 18 jobs before anyone saw that a game nobody plays is won, and that rules
// undid each other (https://github.com/tjgionet/minimum-viable-factory/pull/634).
//   src/outcomes/map.ts            readMap(text), mapProblem(file, text), touches(text, words)
//   src/console/chat.ts            the conversation maps the product before it calls an outcome ready, and is told what is missing
//   src/console/pusher.ts          pusherApp({ mapped: true }) refuses "not_mapped"; src/gate/outcome-merge.ts the same
//   src/coordinator/next-step.ts   an outcome without a settled map is not planned
//   src/console/mailbox.ts         a conflict is shown with every entry of the map that it touches
// No network. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { chat, type Draft } from "../../src/console/chat.ts";
import { readMailbox } from "../../src/console/mailbox.ts";
import { pusherApp } from "../../src/console/pusher.ts";
import { issueSession } from "../../src/console/session.ts";
import { APPROVE_SAYS } from "../../src/console/version.ts";
import { nextStep } from "../../src/coordinator/next-step.ts";
import { decideOutcomePr } from "../../src/gate/outcome-merge.ts";
import { mapProblem, readMap, touches } from "../../src/outcomes/map.ts";
import { proposeForOutcome } from "../../src/product-owner/propose-run.ts";
import { PRODUCT_OWNER_MAP_RULES } from "../../src/product-owner/product-owner.ts";
import { REVIEWER_MAP_RULES } from "../../src/reviewer/reviewer.ts";
import { MemoryGraphStore } from "../../src/store/memory.ts";
import { GRAPH, PRD, PRD_PATH } from "../J-103/tictactoe.ts";

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
const BARE = "# Pong\n\nPersonas: a child\nRepository: acme/game\n\nA ball game.\n\n## Done when\n- The ball comes back\n";
const MAP = "\n## Map\n- Ball speed: the time from top to bottom; it goes up at 20 seconds\n- Ball angle: where it hits the bumper\n- Lives: one is lost for each ball missed\n";
const SETTLED = "\n## Settled\n- The computer returns every ball straight down, so nobody has to play. Decided: it returns the ball at a random angle.\n- At a ball angle of 70° the ball speed is 3 times as high. Decided: 45° at most.\nTrial: the owner played it on 2026-12-30\n";
const WHOLE = BARE + MAP + SETTLED;
const FILE = "outcomes/pong-v4.md";

test("a settled map is read: what can change, what controls it, and what was decided", () => {
  assert.equal(mapProblem(FILE, WHOLE), undefined);
  const m = readMap(WHOLE);
  assert.deepEqual(m.things[1], { name: "Ball angle", controls: "where it hits the bumper" });
  assert.deepEqual(m.entries[0], { found: "The computer returns every ball straight down, so nobody has to play.", decided: "it returns the ball at a random angle." });
  assert.equal(m.trial, "the owner played it on 2026-12-30");
});

test("a missing map, an entry not settled, and a trial nobody answered for are each named", () => {
  const is = (text: string, why: RegExp) => assert.match(mapProblem(FILE, text) ?? "nothing", why);
  is(BARE, /no map/i);
  is(BARE + MAP, /Settled/);
  is(BARE + "\n## Map\n- Ball speed\n" + SETTLED, /Ball speed.*controls/);
  is(WHOLE.replace(" Decided: 45° at most.", ""), /At a ball angle of 70°.*not settled/);
  is(WHOLE.replace("Decided: 45° at most.", "Decided:"), /not settled/);
  is(WHOLE.replace(/Trial:.*/, ""), /[Tt]rial/);
  is(BARE + MAP + "\n## Settled\nTrial: not needed, nothing has to be felt\n", /what was checked/);
  assert.equal(mapProblem(FILE, BARE + MAP + "\n## Settled\n- None found: every pair, the extremes, and what happens if nobody plays. Decided: nothing to decide.\nTrial: not needed, nothing has to be felt\n"), undefined);
});

test("an outcome approved before maps were asked for stays as it is; every later one here has a settled map", () => {
  for (const f of ["outcomes/pong-game-v3.md", "outcomes/tic-tac-toe.md"]) assert.equal(mapProblem(f, read(f)), undefined);
  assert.match(mapProblem("outcomes/pong-game-v4.md", BARE)!, /no map/i);
  for (const f of readdirSync(new URL("../../outcomes/", import.meta.url)).filter((x) => x.endsWith(".md"))) assert.equal(mapProblem(`outcomes/${f}`, read(`outcomes/${f}`)), undefined, f);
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
  const saved: Draft[] = [];
  await chat({ text: "Pong", drafts: { get: async () => undefined, put: async (d) => { saved.push(d); } }, model, modelId: "m", write: () => {}, now: new Date("2026-12-30T12:00:00Z"), newId: () => "d", log: () => {} });
  return { system, told, saved };
}

test("the conversation maps the whole product before it calls an outcome ready", async () => {
  const { system } = await talk(BARE);
  for (const part of [/## Map/, /## Settled/, /Decided:/, /Trial:/, /whole product/, /every pair/i, /in numbers/, /at the same time/, /does nothing/, /leaves/, /devices/, /side effects?.*before you save/is, /something to try/, /find out by building/i]) assert.match(system, part);
  assert.match(system, /only the owner settles/i);
});

test("a draft whose map is not settled is saved, and the conversation is told what is missing", async () => {
  const open = await talk(BARE);
  assert.equal(open.saved.at(-1)!.content, BARE);
  assert.match(open.told, /cannot be approved yet/);
  assert.match(open.told, /no map/i);
  assert.doesNotMatch((await talk(WHOLE)).told, /cannot be approved/);
});

const KEY = "k".repeat(16) + "0123456789abcdefghijklmnopqrstuv", OWNER = 14298783, T0 = new Date("2026-12-30T12:00:00Z");
const ID = "3f2b8c1e-9a4d-4e2f-8b6a-1c2d3e4f5a6b", FACTORY = "acme/factory";
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
async function approve(content: string, main: Record<string, string> = {}, path = "outcomes/pong.md") {
  const put: string[] = [];
  const github: any = { mainSha: async () => "a".repeat(40), fileExists: async () => false, createBranch: async () => {}, putFile: async (_: string, p: string) => { put.push(p); }, openPr: async () => "https://github.com/acme/factory/pull/1",
    readMain: async (p: string) => (main[p] === undefined ? undefined : { text: main[p], sha: "b" }) };
  const handle = pusherApp({ signingKey: async () => KEY, ownerId: OWNER, repository: FACTORY, drafts: { get: async () => ({ id: ID, path, content }) }, github: async () => github, projects: async () => github, mapped: true, now: () => T0, log: () => {} });
  const v = Object.keys(main).length + 1;
  return { r: await handle({ session: issueSession(KEY, OWNER, T0), draftId: ID, sha256: sha(content), ...(v > 1 ? { path: path.replace(".md", `-v${v}.md`) } : {}) }), put };
}

test("an outcome with no settled map cannot be approved, and the page says why", async () => {
  const no = await approve(BARE);
  assert.deepEqual(no.r, { ok: false, reason: "not_mapped" });
  assert.deepEqual(no.put, []);
  assert.match(APPROVE_SAYS["not_mapped"]!, /map/);
  const yes = await approve(WHOLE);
  assert.equal(yes.r.ok, true, JSON.stringify(yes.r));
  assert.deepEqual((await approve(BARE, Object.fromEntries(["", "-v2", "-v3"].map((v) => [`outcomes/pong-game${v}.md`, `${BARE}\n${v}`])), "outcomes/pong-game.md")).r, { ok: false, reason: "not_mapped" }, "the next version of an old one is mapped");
});

test("the gate merges no outcome without a settled map", () => {
  const APP = "console[bot]", head = "c".repeat(40);
  const decide = (content: string) => decideOutcomePr({
    pull: { number: 1, user: { login: APP }, head: { ref: `outcome/${ID}`, sha: head, repo: { full_name: FACTORY } }, base: { ref: "main" } },
    files: [{ filename: "outcomes/pong.md", status: "added" }], commits: [{ sha: head, author: { login: APP }, committer: { login: "web-flow" }, commit: { verification: { verified: true } } }],
    content, checks: [{ name: "test", status: "completed", conclusion: "success" }],
  }, { appLogin: APP, repository: FACTORY, mapped: true });
  assert.deepEqual(decide(BARE), { merge: false, reason: "not_mapped" });
  assert.deepEqual(decide(WHOLE), { merge: true });
});

test("an outcome without a settled map is not planned, by the factory or by hand", async () => {
  const step = (text: string, file = FILE) => nextStep({ product: "acme/game", outcomes: [file], graph: undefined, prd: () => undefined, store: new MemoryGraphStore(), tested: async () => false, decided: [], now: T0, approved: () => ({ text, at: T0.toISOString() }) });
  const none = await step(BARE);
  assert.ok("none" in none && /pong-v4.*map/s.test(none.none), JSON.stringify(none));
  assert.deepEqual(await step(WHOLE), { step: "plan", outcome: FILE });
  assert.deepEqual(await step(BARE, "outcomes/pong-game-v3.md"), { step: "plan", outcome: "outcomes/pong-game-v3.md" });
  let calls = 0;
  const r = await proposeForOutcome({ outcomeFile: FILE, readOutcome: () => BARE, factoryRepository: FACTORY, readGraph: async () => undefined, mapped: true, model: async () => { calls++; throw new Error("no"); }, caps: { calls: 5, tokens: 1e6, deadline: new Date(T0.getTime() + 1e6) } as any, now: () => T0 });
  assert.deepEqual([r.ok, !r.ok && r.reason, calls], [false, "not_mapped", 0]);
});

test("the planner and the reviewer hold the plan to what the owner settled", () => {
  assert.match(PRODUCT_OWNER_MAP_RULES, /## Settled/);
  assert.match(PRODUCT_OWNER_MAP_RULES, /no criterion/i);
  assert.match(REVIEWER_MAP_RULES, /## Settled/);
  assert.match(REVIEWER_MAP_RULES, /challenge/i);
});

test("what a conflict touches is every entry that shares a thing with it", () => {
  const lines = touches(WHOLE, "The ball angle after an obstacle is not said");
  assert.ok(lines.some((l) => l.startsWith("Ball angle:")));
  assert.ok(lines.some((l) => /70°/.test(l) && /Decided: 45°/.test(l)));
  assert.ok(!lines.some((l) => l.startsWith("Lives:")));
  assert.deepEqual(touches(WHOLE, "The page has no title"), []);
  assert.deepEqual(touches(BARE, "The ball angle"), []);
});

test("the owner is shown a conflict with the entries of the map that it touches", async () => {
  const REVIEW = { id: "r1", graph: "exploration", kind: "review", title: "review of J-6", status: "open", payload: { jobs: ["J-6"], at: "2026-12-29T01:00:00.000Z" } };
  const prd = PRD.replace("- A single visible button starts a new game from the initial empty-board state", "- A big button starts a new game [subject: new game; replaces J-4#1]");
  const box = (outcomes?: { file: string; text: string }[]) => readMailbox({
    list: async () => ["acme/game"], budgets: async () => [{ product: "acme/game", monthlyUsd: 10, from: "2026-12", approvedBy: "owner", reason: "r", on: "2026-12-01" }],
    rules: async () => ({ mandates: [], owners: new Map(), waivers: [], ...(outcomes === undefined ? {} : { outcomes }) }),
    open: () => ({ status: { stateFile: async (f: string) => (f === "nodes.jsonl" ? JSON.stringify({ op: "node", node: REVIEW }) + "\n" : ""), actionsRuns: async () => [], hasTests: async () => false,
      productFile: async (p: string) => (p === "graph.md" ? GRAPH : p === PRD_PATH ? prd : undefined) } }) as any,
    failed: (e) => { throw e; },
  }, T0);
  const entry = (await box()).entries.find((e) => e.kind === "replacement")!;
  const text = BARE + "\n## Map\n- New game: the big button\n- Score: seconds\n" + SETTLED;
  const mapped = (await box([{ file: "outcomes/a.md", text: BARE }, { file: FILE, text }])).entries.find((e) => e.kind === "replacement")!;
  assert.equal(mapped.evidence.length, entry.evidence.length + 1);
  assert.match(mapped.evidence.at(-1)!.text, /From the map: New game: the big button/);
  assert.equal(mapped.id, entry.id, "an answer rests on the question, not on what is shown beside it");
});

test("the console, the gate and the planner are each told to ask for the map", () => {
  for (const f of ["src/console/lambda-pusher.ts", "src/gate/outcome-merge-cli.ts", "src/product-owner/propose-cli.ts"]) assert.match(read(f), /mapped: true/, f);
  assert.match(read("src/console/mailbox.ts"), /outcomes\\\//, "the mailbox reads the outcomes");
});
