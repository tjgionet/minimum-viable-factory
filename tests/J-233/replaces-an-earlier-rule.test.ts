// J-233 (ADR-0042, ADR-0029): a new rule replaces an earlier job's, not its own old wording. Found with Pong v3
// (https://github.com/tjgionet/minimum-viable-factory/actions/runs/52439562848).
//   src/product-owner/revise.ts      checkRevision, REVISER_TAG_RULES, reviseJobs with live: the product's live criteria
//   src/product-owner/revise-run.ts  hands reviseJobs the live criteria
// No network. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { checkRevision, REVISER_TAG_RULES, reviseJobs } from "../../src/product-owner/revise.ts";

const GAME = "acme/game";
const prd = (tag: string) => `# PRD-002: Game\n\n## Done when\n- The computer keeps one speed\n\n## Jobs\n\n### J-17 Speed\nRequires: none. Anchors: \`src/\`.\n\n- The computer keeps one speed [subject: computer speed; ${tag}serves 1]\n`;
const line = (tag: string) => `One speed all game [subject: a; ${tag}serves 1]`;
const to = (before: string, after: string) => { const b = prd(before); return checkRevision(b, b.replace(/^- The computer keeps one speed \[.*$/m, `- ${line(after)}`), { challenged: ["J-17"], proven: [] }) as any; };
const live = [{ id: "J-8#3", job: "J-8", text: "The computer speeds up every 20 seconds" }, { id: "J-17#1", job: "J-17", text: "The computer keeps one speed" }];
async function revise(answers: string[]) {
  const prompts: string[] = [];
  const call: any = async (r: any) => { prompts.push(r.prompt); return { output: JSON.stringify({ jobs: [{ id: "J-17", criteria: [line(answers[Math.min(prompts.length, answers.length) - 1]!)] }] }), tokens: 1, costUsd: 0.001 }; };
  const r = await reviseJobs({ intentId: "I", outcome: { file: "outcomes/game.md", text: "# Game" }, repository: GAME, prd: { path: "prd/PRD-002-game.md", text: prd("") }, challenges: [{ id: "c", job: "J-17", missing: "m", why: "w" }], proven: [], call, marker: "M".repeat(32), live });
  return { r, prompts };
}

test("a job cannot replace its own old wording, and may take such a note out again", () => {
  const own = to("", "replaces J-17#4; ");
  assert.deepEqual([own.ok, own.reason], [false, "bad_criterion"]);
  assert.match(own.detail, /J-17 says that it replaces J-17#4, which is no earlier job's criterion/);
  assert.equal(to("replaces J-17#4; ", "").ok, true);
  assert.equal(to("replaces J-17#4; ", "replaces J-8#3; ").ok, true);
  assert.equal(to("replaces J-8#3; ", "").ok, false, "a real one is still kept");
});

test("the reviser is shown the earlier jobs' criteria, and mends a replacement of none of them", async () => {
  const { r, prompts } = await revise(["replaces J-9#9; ", "replaces J-8#3; "]);
  assert.ok(r.ok, JSON.stringify(r));
  assert.match(prompts[0]!, /J-8#3: The computer speeds up every 20 seconds/);
  assert.doesNotMatch(prompts[0]!, /J-17#1: /, "its own are in the PRD, to rewrite");
  assert.match(prompts[1]!, /J-17 says that it replaces J-9#9/);
  assert.match(REVISER_TAG_RULES, /never one of the job you revise/);
});

test("the run hands the reviser the product's live criteria", () => {
  assert.match(readFileSync(new URL("../../src/product-owner/revise-run.ts", import.meta.url), "utf8"), /live: await liveCriteria\(graph,/);
});
