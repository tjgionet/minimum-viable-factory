// J-129 (ADR-0042 point 3): every same-subject pair is decided, by code.
//   src/planning/criteria.ts
//     splitCriterion: besides "replaces", a tag may name "refines J-n#m[, …]" and "unrelated J-n#m[, …]", in any order;
//       each list appears in the result only when the tag names it
//     CriterionNode / criteriaOf carry refines and unrelated, from a job's refines and unrelated lists
//     undecidedPairs(nodes, replaced) -> [{ by, other, subject }]: two criteria of different jobs with the same subject,
//       where neither names the other as replaced, refined or unrelated, and neither is replaced; "by" is the one of the
//       later job (higher number); sorted by "by", then "other"
//   src/build-job/product-jobs.ts: parseProductJobs and productStore carry refines and unrelated
//   src/planning/gaps.ts undecidedPairsIn(store): the same pairs, from the store's criterion nodes and its confirmed
//     replacements; src/measure/product-measures-cli.ts prints them
//   src/product-owner/product-owner.ts
//     PRODUCT_OWNER_PLANNING_RULES tell the product owner to name each live criterion a new one shares a subject with
//     liveSubjectsBlock(nodes): the live criteria by subject, one line per criterion, "<subject>: <J-n#m> <text>"
//     proposeJobs, with planning: reads the product's PRDs (through planning.read, not counted as the agent's reads),
//       puts the block in the prompt, and refuses (REFUSALS.undecidedPair, "undecided_pair") a proposal whose new
//       criterion shares a subject with a live criterion it does not name, naming both
// No network calls. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { criteriaOf, splitCriterion, undecidedPairs, type CriterionNode } from "../../src/planning/criteria.ts";
import { parseProductJobs, productStore } from "../../src/build-job/product-jobs.ts";
import { undecidedPairsIn } from "../../src/planning/gaps.ts";
import { liveSubjectsBlock, PRODUCT_OWNER_PLANNING_RULES, proposeJobs, REFUSALS } from "../../src/product-owner/product-owner.ts";
import { ANSWER_TOOL, type PlanningContext } from "../../src/planning/locked-tests.ts";
import type { MeteredCall, ModelRequest, ModelResponse } from "../../src/run/run.ts";
import { GRAPH, OUTCOME, PRD, PRD_PATH, PRODUCT } from "../J-103/tictactoe.ts";

test("a tag names refined and unrelated criteria beside replaced ones, in any order", () => {
  assert.deepEqual(splitCriterion("x [subject: s; refines J-4#2; replaces J-5#1; unrelated J-1#1, J-2#2]"),
    { text: "x", subject: "s", replaces: ["J-5#1"], refines: ["J-4#2"], unrelated: ["J-1#1", "J-2#2"] });
  assert.deepEqual(splitCriterion("x [subject: s; unrelated J-3#1]"), { text: "x", subject: "s", unrelated: ["J-3#1"] });
  assert.deepEqual(splitCriterion("x [subject: s]"), { text: "x", subject: "s" });
  assert.throws(() => splitCriterion("x [subject: s; refine J-4#2]"));
  assert.throws(() => splitCriterion("x [subject: s; unrelated J-4]"));
});

const node = (id: string, subject: string | undefined, links: Partial<Pick<CriterionNode, "replaces" | "refines" | "unrelated">> = {}): CriterionNode =>
  ({ id, job: id.split("#")[0]!, text: `text of ${id}`, ...(subject ? { subject } : {}), ...links });

test("a pair is undecided until one names the other; a replaced criterion and the same job are in no pair", () => {
  const none = new Set<string>();
  assert.deepEqual(undecidedPairs([node("J-2#1", "a"), node("J-10#1", "a"), node("J-3#1", "b")], none),
    [{ by: "J-10#1", other: "J-2#1", subject: "a" }], "by the later job, compared by number");
  assert.deepEqual(undecidedPairs([node("J-2#1", "a"), node("J-3#1", "a", { refines: ["J-2#1"] })], none), []);
  assert.deepEqual(undecidedPairs([node("J-2#1", "a"), node("J-3#1", "a", { unrelated: ["J-2#1"] })], none), []);
  assert.deepEqual(undecidedPairs([node("J-2#1", "a"), node("J-3#1", "a", { replaces: ["J-2#1"] })], none), []);
  assert.deepEqual(undecidedPairs([node("J-2#1", "a", { refines: ["J-3#1"] }), node("J-3#1", "a")], none), [], "either side may name it");
  assert.deepEqual(undecidedPairs([node("J-2#1", "a"), node("J-3#1", "a")], new Set(["J-2#1"])), [], "a replaced criterion");
  assert.deepEqual(undecidedPairs([node("J-2#1", "a"), node("J-2#2", "a"), node("J-3#1", undefined)], none), [], "same job; no subject");
  assert.deepEqual(undecidedPairs([node("J-4#1", "a"), node("J-2#1", "a"), node("J-3#1", "a", { refines: ["J-2#1"] })], none),
    [{ by: "J-4#1", other: "J-2#1", subject: "a" }, { by: "J-4#1", other: "J-3#1", subject: "a" }],
    "sorted by by, then other");
});

// J-3#3 and J-4#3 share a subject; J-5#5 has one of its own.
const TAGGED = PRD
  .replace("- The board state updates immediately after a tap", "- The board state updates immediately after a tap [subject: board updates]")
  .replace("- The bot's move is applied before the player can tap again", "- The bot's move is applied before the player can tap again [subject: board updates]")
  .replace("- The announcement uses simple language appropriate for a 5-year-old", "- The announcement uses simple language appropriate for a 5-year-old [subject: result words]");

test("the product's graph carries the links, and the gap list names its undecided pairs", async () => {
  const jobs = parseProductJobs(GRAPH, (p) => (p === PRD_PATH ? TAGGED : undefined));
  assert.deepEqual(await undecidedPairsIn(await productStore(jobs)), [{ by: "J-4#3", other: "J-3#3", subject: "board updates" }]);

  const refined = TAGGED.replace("tap again [subject: board updates]", "tap again [subject: board updates; refines J-3#3]");
  const jobs2 = parseProductJobs(GRAPH, (p) => (p === PRD_PATH ? refined : undefined));
  assert.deepEqual(criteriaOf(jobs2).find((c) => c.id === "J-4#3")?.refines, ["J-3#3"]);
  assert.deepEqual(await undecidedPairsIn(await productStore(jobs2)), []);

  const store = await productStore(jobs);
  await store.addEdge({ src: "J-4#3", dst: "J-3#3", kind: "supersedes" });
  assert.deepEqual(await undecidedPairsIn(store), [], "a confirmed replacement ends the pair");

  const cli = readFileSync(new URL("../../src/measure/product-measures-cli.ts", import.meta.url), "utf8");
  assert.match(cli, /undecidedPairsIn\(/, "the product measures CLI prints them");
});

test("the live subjects block lists each live criterion with a subject, by subject", () => {
  const nodes = criteriaOf(parseProductJobs(GRAPH, (p) => (p === PRD_PATH ? TAGGED : undefined)));
  const block = liveSubjectsBlock(nodes);
  assert.ok(block.includes("board updates: J-3#3 The board state updates immediately after a tap"), block);
  assert.ok(block.includes("board updates: J-4#3 The bot's move is applied before the player can tap again"), block);
  assert.ok(block.includes("result words: J-5#5 "), block);
  assert.ok(!block.includes("J-1#1"), "a criterion with no subject is not listed");
  assert.ok(block.indexOf("board updates: J-3#3") < block.indexOf("result words:"), "grouped by subject");
});

const MARKER = "0123456789abcdef0123456789abcdef";
const proposal = (tag: string) => JSON.stringify({ repository: PRODUCT, prd: { id: "PRD-002", title: "Faster board" },
  jobs: [{ id: "J-7", title: "Faster board", criteria: ["The first criterion has its own subject [subject: sound]", `The board updates within 100 ms ${tag}`], requires: ["J-6"], anchors: ["src/"] }] });

function answering(text: string): MeteredCall & { requests: ModelRequest[] } {
  const requests: ModelRequest[] = [];
  const f = (async (r: ModelRequest): Promise<ModelResponse> => { requests.push(structuredClone(r)); return { output: "", calls: [{ id: "a", name: ANSWER_TOOL.name, input: { text } }], tokens: 10, costUsd: 0.001 }; }) as MeteredCall & { requests: ModelRequest[] };
  f.requests = requests;
  return f;
}

const planning = (): PlanningContext => ({ index: [], read: async (p) => (p === PRD_PATH ? TAGGED : undefined), reads: [], refused: [] });
const ask = (call: MeteredCall, p: PlanningContext) => proposeJobs({ intentId: "I", outcome: { file: "outcomes/tic-tac-toe-v2.md", text: OUTCOME }, factoryRepository: "tjgionet/minimum-viable-factory", granted: [PRODUCT], readGraph: async () => GRAPH, call, marker: MARKER, planning: p });

test("the product owner sees the live subjects, and a proposal that leaves a pair undecided is refused", async () => {
  assert.match(PRODUCT_OWNER_PLANNING_RULES, /refines J-n#m/);
  assert.match(PRODUCT_OWNER_PLANNING_RULES, /unrelated J-n#m/);

  const c = answering(proposal("[subject: board updates]"));
  const p = planning();
  const r = await ask(c, p);
  assert.equal(r.ok, false);
  assert.equal((r as { reason: string }).reason, REFUSALS.undecidedPair);
  assert.equal(REFUSALS.undecidedPair, "undecided_pair");
  const why = JSON.stringify(r);
  assert.ok(why.includes("J-7#2") && why.includes("J-3#3") && why.includes("J-4#3"), why);
  assert.ok(c.requests[0]!.prompt.includes("board updates: J-3#3"), "the block is in the prompt");
  assert.deepEqual(p.reads, [], "the factory's own reads are not the agent's");

  const ok = await ask(answering(proposal("[subject: board updates; refines J-3#3; unrelated J-4#3]")), planning());
  assert.ok(ok.ok, JSON.stringify(ok));
  const half = await ask(answering(proposal("[subject: board updates; refines J-3#3]")), planning());
  assert.equal(half.ok, false, "every live criterion with the subject is named");
});
