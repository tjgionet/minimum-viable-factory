// J-235 (ADR-0042, ADR-0029): a criterion states its own fact, and an objection the plan has already answered is not raised.
// Found with Pong v3 (https://github.com/tjgionet/minimum-viable-factory/actions/runs/52450996322): four of nine challenges
// said that a new rule contradicts earlier ones, which its own tag already named as replaced; and two lines of the outcome
// said "This replaces version 2's rule", which is no fact about the product.
//   src/planning/criteria.ts            aboutAnother(criterion): whether its words, its tag aside, speak of another criterion
//   src/product-owner/product-owner.ts  proposeJobs refuses one, to be mended
//   src/product-owner/revise.ts         checkRevision refuses one, to be mended
//   src/reviewer/reviewer.ts            reviewCriteria: leftOut, the challenges the plan already answers
//   src/console/chat.ts                 what the outcome's conversation is told
// No network. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { aboutAnother } from "../../src/planning/criteria.ts";
import { prdJobs } from "../../src/planning/prd.ts";
import { checkRevision } from "../../src/product-owner/revise.ts";
import { proposeJobs } from "../../src/product-owner/product-owner.ts";
import { reviewCriteria } from "../../src/reviewer/reviewer.ts";

const GAME = "acme/game", OLD = "- The computer keeps one speed [subject: computer speed; replaces J-8#3, J-8#4; serves 1]";
const PRD = `# PRD-002: Game\n\n## Done when\n- The computer keeps one speed\n\n## Jobs\n\n### J-17 Speed\nRequires: none. Anchors: \`src/\`.\n\n${OLD}\n`;
const OUTCOME = { file: "outcomes/game.md", text: `# Game\n\nPersonas: a child\nRepository: ${GAME}\n\nA game.\n\n## Done when\n- The computer keeps one speed\n` };
const planning = { index: [], read: async () => undefined, reads: [], refused: [] } as any;
function model(answers: string[]) {
  const prompts: string[] = [];
  const call: any = async (r: any) => {
    prompts.push(r.prompt);
    const tool = r.tools.find((t: any) => t.name !== "read_files");
    return { output: "", calls: [{ id: `a${prompts.length}`, name: tool.name, input: { text: answers[Math.min(prompts.length, answers.length) - 1]! } }], tokens: 1, costUsd: 0.001 };
  };
  return { prompts, call };
}

test("a criterion's words are about the product, and only its tag names another criterion", () => {
  for (const bad of [
    "The computer keeps one speed. This replaces version 2's rule that it gets faster.",
    "A new ball starts at an angle, unlike J-5#1 [subject: angle; serves 1]",
    "PRD-001-C22 no longer holds",
    "The earlier rule on speed is replaced by one speed",
  ]) assert.equal(aboutAnother(bad), true, bad);
  for (const good of [
    OLD.slice(2),
    "Tapping Play Again replaces the end screen with a new game",
    "The word 'Bot' is replaced with a picture",
    "The ball no longer moves once the game has ended",
    "Level 2 is faster than level 1",
  ]) assert.equal(aboutAnother(good), false, good);
});

test("a plan or a revision that speaks of another criterion is sent back to be mended", async () => {
  const wordy = "One speed, which replaces version 2's rule [subject: a; replaces J-8#3, J-8#4; serves 1]";
  const revised = checkRevision(PRD, PRD.replace(OLD, `- ${wordy}`), { challenged: ["J-17"], proven: [] });
  assert.deepEqual([revised.ok, (revised as any).reason], [false, "bad_criterion"]);
  assert.match((revised as any).detail, /states its own fact/);
  const plan = (c: string) => JSON.stringify({ repository: GAME, prd: { id: "PRD-001", title: "Game" }, jobs: [{ id: "J-1", title: "Speed", criteria: [c], requires: [], anchors: ["src/"] }] });
  const m = model([plan("One speed. This replaces version 2's rule [subject: a; serves 1]"), plan("One speed [subject: a; serves 1]")]);
  const r = await proposeJobs({ intentId: "I", outcome: OUTCOME, factoryRepository: "acme/factory", granted: [GAME], readGraph: async () => undefined, call: m.call, marker: "M".repeat(32), planning } as any);
  assert.ok(r.ok, JSON.stringify(r));
  assert.match(m.prompts[1]!, /J-1#1 [^\n]*states its own fact/);
});

test("a challenge that only repeats a replacement the plan names is left out, and shown as such", async () => {
  const of = (missing: string, why = "the two cannot both pass") => ({ job: "J-17", criterion: 1, missing, why });
  const answered = of("Locked test J-8#3 asserts the speed increases, contradicting one constant speed", "J-8#4 contradicts it too");
  const others = [
    of("Locked test J-11#10 asserts a faster computer late in the game, contradicting one constant speed"),
    of("Locked tests J-8#3 and J-11#10 both contradict one constant speed"),
    of("Nothing says what the speed is; J-8#3 used to say it", "a test would miss a computer that stands still"),
    of("Criterion bundles two behaviours", "J-155 requires one test each"),
  ];
  const run = (challenges: unknown[]) => reviewCriteria({ intentId: "I", outcome: OUTCOME, jobs: prdJobs(PRD), call: model([JSON.stringify({ challenges })]).call, marker: "M".repeat(32), planning });
  const r = await run([answered, ...others]);
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepEqual(r.challenges, others);
  assert.deepEqual(r.leftOut, [answered]);
  assert.match(readFileSync(new URL("../../src/reviewer/review-cli.ts", import.meta.url), "utf8"), /leftOut/);
});

test("the outcome's conversation is told that a Done when line states its own fact", () => {
  assert.match(readFileSync(new URL("../../src/console/chat.ts", import.meta.url), "utf8"), /never that it replaces or changes an earlier one/);
});
