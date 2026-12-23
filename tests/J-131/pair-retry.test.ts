// J-131 (ADR-0042, ADR-0029): a proposal refused for an undecided pair gets one more answer.
//   src/product-owner/product-owner.ts
//     PRODUCT_OWNER_RETRY_RULES: the product owner's rules for its second answer: its answer was refused, and it
//       answers again changing only what the refusal names, naming each listed pair as replaces, refines or unrelated
//     proposeJobs, with planning: when checkPairs refuses (undecided_pair), asks once more with the retry rules, its
//       refused answer and the refusal; the second answer is checked the same way; a second refusal is returned;
//       no other refusal is retried
//   Lesson from run 51401429395 (tictactoe v8): the refusal named every pair, but the run ended with nothing.
// No network calls. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { PRODUCT_OWNER_RETRY_RULES, proposeJobs, REFUSALS } from "../../src/product-owner/product-owner.ts";
import { ANSWER_TOOL, type PlanningContext } from "../../src/planning/locked-tests.ts";
import type { MeteredCall, ModelRequest, ModelResponse } from "../../src/run/run.ts";
import { GRAPH, OUTCOME, PRD, PRD_PATH, PRODUCT } from "../J-103/tictactoe.ts";

const MARKER = "0123456789abcdef0123456789abcdef";
const TAGGED = PRD.replace("- The board state updates immediately after a tap", "- The board state updates immediately after a tap [subject: board updates]");

const proposal = (tag: string, id = "PRD-002") => JSON.stringify({ repository: PRODUCT, prd: { id, title: "Faster board" },
  jobs: [{ id: "J-7", title: "Faster board", criteria: [`The board updates within 100 ms ${tag}`], requires: ["J-6"], anchors: ["src/"] }] });

/** Answers each request with the next text, through the answer tool. */
function answering(texts: string[]): MeteredCall & { requests: ModelRequest[] } {
  const requests: ModelRequest[] = [];
  let i = 0;
  const f = (async (r: ModelRequest): Promise<ModelResponse> => {
    requests.push(structuredClone(r));
    const text = texts[Math.min(i++, texts.length - 1)]!;
    return { output: "", calls: [{ id: `a${i}`, name: ANSWER_TOOL.name, input: { text } }], tokens: 10, costUsd: 0.001 };
  }) as MeteredCall & { requests: ModelRequest[] };
  f.requests = requests;
  return f;
}

const planning = (): PlanningContext => ({ index: [], read: async (p) => (p === PRD_PATH ? TAGGED : undefined), reads: [], refused: [] });
const ask = (call: MeteredCall) => proposeJobs({ intentId: "I", outcome: { file: "outcomes/tic-tac-toe-v2.md", text: OUTCOME }, factoryRepository: "tjgionet/minimum-viable-factory", granted: [PRODUCT], readGraph: async () => GRAPH, call, marker: MARKER, planning: planning() });

test("the retry rules say the answer was refused and to fix only the pairs the refusal names", () => {
  assert.match(PRODUCT_OWNER_RETRY_RULES, /refused/);
  assert.match(PRODUCT_OWNER_RETRY_RULES, /replaces, refines or unrelated/);
  assert.match(PRODUCT_OWNER_RETRY_RULES, /only/);
});

test("an undecided pair, then a named one: accepted after two answers, and the second prompt shows the refusal", async () => {
  const refused = proposal("[subject: board updates]");
  const c = answering([refused, proposal("[subject: board updates; refines J-3#3]")]);
  const r = await ask(c);
  assert.ok(r.ok, JSON.stringify(r));
  assert.equal(c.requests.length, 2);
  const second = c.requests[1]!.prompt;
  assert.ok(second.includes(PRODUCT_OWNER_RETRY_RULES.split("\n")[0]!), "the retry rules are in the second prompt");
  assert.ok(second.includes("J-7#1 and J-3#3"), "the refusal, naming the pair, is in the second prompt");
  assert.ok(second.includes(refused) || second.includes(JSON.stringify(refused).slice(1, -1)), "the refused answer is in the second prompt");
  assert.ok(!c.requests[0]!.prompt.includes(PRODUCT_OWNER_RETRY_RULES.split("\n")[0]!), "not in the first");
});

test("two undecided answers: refused after exactly two", async () => {
  const c = answering([proposal("[subject: board updates]")]);
  const r = await ask(c);
  assert.equal(r.ok, false);
  assert.equal((r as { reason: string }).reason, REFUSALS.undecidedPair);
  assert.equal(c.requests.length, 2);
});

test("no other refusal is retried", async () => {
  const c = answering([proposal("[subject: board updates; refines J-3#3]", "PRD-001")]);
  const r = await ask(c);
  assert.equal(r.ok, false);
  assert.equal((r as { reason: string }).reason, REFUSALS.reusedId);
  assert.equal(c.requests.length, 1);
});
