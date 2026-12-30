// J-248 (ADR-0058, ADR-0029): the key promises are found before any test is written. The failure that led to it: Pong's 12 lines
// became about 140 locked rules (https://github.com/tjgionet/minimum-viable-factory/pull/652).
//   src/outcomes/promises.ts   promisesProblem(file, text): J-247's, then each Done when line has its reason in "## Promises"
//     "- <number of the Done when line>: <why the owner would be upset to lose it, in their words>", and no two lines say the same.
//     A doubt about a line is an entry of "## Settled", which holds the outcome until the owner decides (J-239).
//   src/product-owner/product-owner.ts   PRODUCT_OWNER_PROMISE_RULES, and src/reviewer/reviewer.ts REVIEWER_PROMISE_RULES, each given with such an outcome
// No network. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chat } from "../../src/console/chat.ts";
import { mapProblem } from "../../src/outcomes/map.ts";
import { promisesProblem } from "../../src/outcomes/promises.ts";
import { PRODUCT_OWNER_PROMISE_RULES, proposeJobs } from "../../src/product-owner/product-owner.ts";
import { REVIEWER_PROMISE_RULES, reviewCriteria } from "../../src/reviewer/reviewer.ts";

const FILE = "outcomes/pong-play.md";
const outcome = (lines: string[], reasons: string[], settled = "- Nobody had to play. Decided: returns are at a random angle.") =>
  `# Pong\n\nPersonas: a child\nRepository: acme/game\n\nA ball game.\n\n## Done when\n${lines.map((l) => `- ${l}\n`).join("")}\n## Map\n- Ball angle: random for a return\n\n## Settled\n${settled}\nTrial: the owner played it\n\n` +
  `## Promises\nStarts from: a version the owner liked: the trial of 2026-12-30\n${reasons.map((r) => `- ${r}\n`).join("")}`;
const TWO = ["A game nobody plays is lost", "Winning shows fireworks"], WHY = ["1: I want my child to play, not watch", "2: that is the moment they wait for"];

test("[J-248#1] every line has the owner's reason, and no two lines say the same", () => {
  assert.equal(promisesProblem(FILE, outcome(TWO, WHY)), undefined);
  const no: [string, string[], string[], RegExp][] = [
    ["a line with no reason", TWO, WHY.slice(0, 1), /Winning shows fireworks/],
    ["an empty reason", TWO, [WHY[0]!, "2:"], /Winning shows fireworks/],
    ["a reason for no line", TWO, [...WHY, "3: more"], /\b3\b/],
    ["two reasons for one line", TWO, [...WHY, "2: again"], /\b2\b/],
    ["two lines that say the same", ["Winning shows fireworks", "winning  shows Fireworks."], WHY, /same/],
  ];
  for (const [what, lines, reasons, why] of no) assert.match(promisesProblem(FILE, outcome(lines, reasons)) ?? "nothing", why, what);
  assert.match(promisesProblem(FILE, outcome(TWO, WHY).replace(/Starts from:.*/, ""))!, /Starts from/, "what J-247 asks comes first");
  assert.equal(promisesProblem("outcomes/pong-game-v4.md", readFileSync(new URL("../../outcomes/pong-game-v4.md", import.meta.url), "utf8")), undefined);
});

test("[J-248#2] the initiative decides how many promises there are: no number is refused", () => {
  for (const n of [1, 5, 11, 20, 60]) {
    const each = Array.from({ length: n }, (_, i) => i + 1);
    assert.equal(promisesProblem(FILE, outcome(each.map((i) => `Promise ${i} holds`), each.map((i) => `${i}: reason ${i}`))), undefined, `${n} promises`);
  }
});

test("[J-248#3] a doubt about a promise holds the outcome until the owner answers it", () => {
  const doubt = "- Line 2 only says how the game works; simpler: leave it out.";
  assert.match(mapProblem(FILE, outcome(TWO, WHY, doubt))!, /Line 2.*not settled/);
  assert.equal(mapProblem(FILE, outcome(TWO, WHY, `${doubt} Decided: it stays, my child loves it.`)), undefined);
});

test("[J-248#4] the conversation puts three questions to each line, and sets no number", async () => {
  let system = "";
  await chat({ text: "Pong", promised: true, drafts: { get: async () => undefined, put: async () => {} }, modelId: "m", write: () => {}, now: new Date("2026-12-30T12:00:00Z"), newId: () => "d", log: () => {},
    model: (input: any) => { system = input.system.map((s: any) => s.text).join(""); return (async function* () { yield { messageStop: { stopReason: "end_turn" } }; })() as any; } });
  for (const part of [/upset to lose/i, /one meaning/i, /another line say the same/i, /only says? how the product works/i, /simpler wording/i, /## Settled/, /no number/i, /"- <number of the line>: <[^>]*their words[^>]*>"/i]) assert.match(system, part);
});

test("[J-248#5] the planner turns promises into rules, and nothing else", async () => {
  for (const part of [/one criterion for (each|a) promise/i, /unless one test cannot check it/i, /concept/i, /nothing to test: no promise/i]) assert.match(PRODUCT_OWNER_PROMISE_RULES, part);
  const asked = async (text: string) => {
    let seen = "";
    await proposeJobs({ outcome: { file: FILE, text }, factoryRepository: "acme/factory", granted: ["acme/game"], readGraph: async () => undefined, covers: true, intentId: "I", call: async (r: any) => { seen = JSON.stringify(r); throw new Error("stop"); } } as any).catch(() => {});
    assert.notEqual(seen, "");
    return seen.includes(JSON.stringify(PRODUCT_OWNER_PROMISE_RULES).slice(1, -1));
  };
  assert.equal(await asked(outcome(TWO, WHY)), true);
  assert.equal(await asked(outcome(TWO, WHY).replace(/## Promises[\s\S]*/, "")), false);
});

test("[J-248#6] the reviewer asks for no rule beyond the promises", async () => {
  assert.match(REVIEWER_PROMISE_RULES, /no challenge/i);
  assert.match(REVIEWER_PROMISE_RULES, /nothing to test: no promise/i);
  const asked = async (text: string) => {
    let seen = "";
    await reviewCriteria({ outcome: { file: FILE, text }, jobs: [{ id: "J-1", title: "The game", criteria: ["A game nobody plays is lost"] }], intentId: "I", call: async (r: any) => { seen = JSON.stringify(r); throw new Error("stop"); } } as any).catch(() => {});
    assert.notEqual(seen, "");
    return seen.includes(JSON.stringify(REVIEWER_PROMISE_RULES).slice(1, -1));
  };
  assert.equal(await asked(outcome(TWO, WHY)), true);
  assert.equal(await asked(outcome(TWO, WHY).replace(/## Promises[\s\S]*/, "")), false);
});
