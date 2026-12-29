// J-231 (ADR-0042, ADR-0041, ADR-0029): a new rule that replaces an old one says so to everyone. Found with Pong v3
// (https://github.com/tjgionet/minimum-viable-factory/actions/runs/52433393535 and .../52433832396): the reviser dropped each
// "replaces", the reviewer was never shown one, and the planner was told to write lines no test can prove.
//   src/product-owner/revise.ts         checkRevision, reviseJobs, REVISER_TAG_RULES, REVISER_PLANNING_RULES
//   src/product-owner/product-owner.ts  proposeJobs, PRODUCT_OWNER_PLANNING_RULES
//   src/reviewer/reviewer.ts            reviewCriteria, REVIEWER_REPLACES_RULES
// No network. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { prdJobs } from "../../src/planning/prd.ts";
import { PRODUCT_OWNER_PLANNING_RULES, proposeJobs } from "../../src/product-owner/product-owner.ts";
import { checkRevision, REVISER_PLANNING_RULES, REVISER_TAG_RULES, reviseJobs } from "../../src/product-owner/revise.ts";
import { REVIEWER_REPLACES_RULES, reviewCriteria } from "../../src/reviewer/reviewer.ts";

const GAME = "acme/game", OLD = "- The computer keeps one speed [subject: computer speed; replaces J-8#3, J-8#4; serves 1]";
const PRD = `# PRD-002: Game\n\n## Done when\n- The computer keeps one speed\n\n## Jobs\n\n### J-17 Speed\nRequires: none. Anchors: \`src/\`.\n\n${OLD}\n`;
const OUTCOME = { file: "outcomes/game.md", text: `# Game\n\nPersonas: a child\nRepository: ${GAME}\n\nA game.\n\n## Done when\n- The computer keeps one speed\n` };
const TELLS = 'Owner: change locked test tests/J-8/speed.spec.ts "speeds up" [subject: old test; serves 1]';
const planning = { index: [], read: async () => undefined, reads: [], refused: [] } as any;
const to = (...lines: string[]) => checkRevision(PRD, PRD.replace(OLD, lines.join("\n")), { challenged: ["J-17"], proven: [] });
function model(answers: string[]) {
  const prompts: string[] = [];
  const call: any = async (r: any) => {
    prompts.push(r.prompt);
    const tool = r.tools.find((t: any) => t.name !== "read_files");
    return { output: "", calls: [{ id: `a${prompts.length}`, name: tool.name, input: { text: answers[Math.min(prompts.length, answers.length) - 1]! } }], tokens: 1, costUsd: 0.001 };
  };
  return { prompts, call };
}

test("a revision may split a replacement but not lose it", () => {
  assert.equal(to("- One speed at the start [subject: a; replaces J-8#3; serves 1]", "- One speed at the end [subject: b; replaces J-8#4; serves 1]").ok, true);
  const r = to("- One speed [subject: a; replaces J-8#3; serves 1]");
  assert.deepEqual([r.ok, (r as any).reason], [false, "bad_criterion"]);
  assert.match((r as any).detail, /J-17 no longer says that it replaces J-8#4/);
  assert.equal(to("- One speed [subject: a; replaces J-8#3, J-8#4, J-11#10; serves 1]").ok, true, "it may name one more");
});

test("the reviser is told the form that names what is replaced, and mends a revision that lost it", async () => {
  assert.match(REVISER_TAG_RULES, /\[subject: <a few lowercase words>; replaces J-n#m; serves N\]/);
  const answer = (tag: string) => JSON.stringify({ jobs: [{ id: "J-17", criteria: [`One speed all game [subject: a; ${tag}serves 1]`] }] });
  const m = model([answer(""), answer("replaces J-8#3, J-8#4; ")]);
  const r = await reviseJobs({ intentId: "I", outcome: OUTCOME, repository: GAME, prd: { path: "prd/PRD-002-game.md", text: PRD }, challenges: [{ id: "c", job: "J-17", missing: "m", why: "w" }], proven: [], call: m.call, marker: "M".repeat(32), planning });
  assert.ok(r.ok, JSON.stringify(r));
  assert.match(m.prompts[1]!, /no longer says that it replaces J-8#3, J-8#4/);
});

test("a line that tells the owner to change a test is no criterion", async () => {
  const revised = to(OLD, `- ${TELLS}`);
  assert.deepEqual([revised.ok, (revised as any).reason], [false, "bad_criterion"]);
  assert.match((revised as any).detail, /no test can prove/);
  for (const rules of [PRODUCT_OWNER_PLANNING_RULES, REVISER_PLANNING_RULES]) assert.doesNotMatch(rules, /beginn?(ing|s) 'Owner:/);
  const plan = (c: string) => JSON.stringify({ repository: GAME, prd: { id: "PRD-001", title: "Game" }, jobs: [{ id: "J-1", title: "Speed", criteria: [c], requires: [], anchors: ["src/"] }] });
  const m = model([plan(TELLS), plan("One speed [subject: a; serves 1]")]);
  const r = await proposeJobs({ intentId: "I", outcome: OUTCOME, factoryRepository: "acme/factory", granted: [GAME], readGraph: async () => undefined, call: m.call, marker: "M".repeat(32), planning } as any);
  assert.ok(r.ok, JSON.stringify(r));
  assert.match(m.prompts[1]!, /J-1#1 tells the owner to do something/);
});

test("the reviewer is shown what each criterion replaces, and that the old test changes with it", async () => {
  const m = model(['{"challenges": []}']);
  const r = await reviewCriteria({ intentId: "I", outcome: OUTCOME, jobs: prdJobs(PRD), call: m.call, marker: "M".repeat(32), planning });
  assert.ok(r.ok, JSON.stringify(r));
  assert.ok(m.prompts[0]!.includes(REVIEWER_REPLACES_RULES));
  assert.match(m.prompts[0]!, /"replaces": \{\s*"1": \[\s*"J-8#3",\s*"J-8#4"\s*\]/);
  assert.match(REVIEWER_REPLACES_RULES, /raise no challenge because the two contradict/);
});
