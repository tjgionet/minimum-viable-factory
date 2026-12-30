// J-241 (ADR-0055, ADR-0029, V7): a plan is checked item by item. The failure that led to it: Pong v4's plan
// (https://github.com/tjgionet/minimum-viable-factory/actions/runs/52580582704) said 45° beside jobs not yet built that said 70°,
// had no rule for four entries of its map, and could fail an older test that taps a key. The reviewer had been shown none of it.
//   src/reviewer/checklist.ts           pairsToCompare, checklist, testsBeside, readChecks
//   src/reviewer/review-run.ts          reviewForOutcome({ everyRule: true })
//   src/product-owner/product-owner.ts  proposeJobs({ covers: true })
//   src/reviewer/exam.ts                grade, readCases, examReport; its cases are verification/review-exam.json
// No network. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { COVER_RETRY_RULES, PRODUCT_OWNER_COVER_RULES, proposeJobs } from "../../src/product-owner/product-owner.ts";
import { checklist, pairsToCompare } from "../../src/reviewer/checklist.ts";
import { examReport, grade, readCases } from "../../src/reviewer/exam.ts";
import { reviewForOutcome } from "../../src/reviewer/review-run.ts";
import { REVIEWER_CHECKLIST_RULES } from "../../src/reviewer/reviewer.ts";

const GAME = "acme/game";
const OUTCOME = `# Game\n\nPersonas: a child\nRepository: ${GAME}\n\nA ball game.\n\n## Done when\n- No ball is steeper than 45°\n\n## Map\n- Ball angle: where it hits the bumper\n\n## Settled\n- An obstacle may appear where a ball is. Decided: that counts as hitting it.\nTrial: not needed, nothing has to be felt\n`;
const NEW = "No ball ever travels at more than 45° from straight up or down [subject: ball angle limit; serves 1]";
const prd = (id: string, title: string, jobs: string) => `# ${id}: ${title}\n\n## Done when\n- No ball is steeper than 45°\n\n## Jobs\n\n${jobs}`;
const job = (id: string, title: string, ...criteria: string[]) => `### ${id} ${title}\nRequires: none. Anchors: \`src/\`.\n\n${criteria.map((c) => `- ${c}`).join("\n")}\n\n`;
const FILES: Record<string, string> = {
  "graph.md": `# Graph\n\n## Outcomes\n\n| ID | Outcome | Factory outcome |\n|---|---|---|\n| [PRD-001](prd/PRD-001-game.md) | Game | outcomes/game.md |\n| [PRD-002](prd/PRD-002-angle.md) | Angle | outcomes/angle.md |\n\n## Jobs\n\n| Job | Title | Requires |\n|---|---|---|\n| J-1 | Ball | none |\n| J-2 | Sounds | none |\n| J-3 | Limit | J-1 |\n`,
  "prd/PRD-001-game.md": prd("PRD-001", "Game", job("J-1", "Ball", "A ball travelling at 70° from straight up reaches the top in 3 seconds") + job("J-2", "Sounds", "A sound plays when a life is lost")),
  "prd/PRD-002-angle.md": prd("PRD-002", "Angle", job("J-3", "Limit", NEW)),
  "tests/J-1/ball.spec.ts": 'import { test } from "@playwright/test";\n\ntest("a steep ball [J-1#1]", async ({ page }) => {\n  await startBallAt(page, 70);\n});\n\ntest("another [J-1#2]", async () => {\n  await somethingElse();\n});\n',
};
const planning = async () => ({ index: ['tests/J-1/ball.spec.ts (job J-1): "a steep ball [J-1#1]"; "another [J-1#2]"'], read: async (p: string) => FILES[p], reads: [], refused: [] }) as any;

function answers(...texts: string[]) {
  const prompts: string[] = [];
  const model: any = async (r: any) => {
    prompts.push(r.prompt);
    const tool = r.tools.find((t: any) => t.name !== "read_files");
    return { output: "", calls: [{ id: `a${prompts.length}`, name: tool.name, input: { text: texts[Math.min(prompts.length, texts.length) - 1]! } }], tokens: 1, costUsd: 0.001 };
  };
  return { prompts, model };
}
const caps = () => ({ calls: 9, tokens: 1e6, deadline: new Date(Date.now() + 60_000) });
const review = (model: any) => reviewForOutcome({
  outcomeFile: "outcomes/angle.md", readOutcome: () => OUTCOME, factoryRepository: "acme/factory", planning, everyRule: true,
  readFile: async (_r: string, p: string) => FILES[p], model, caps: caps(), now: () => new Date(),
} as any);
const said = (checks: Record<string, string>, challenges: unknown[] = []) => JSON.stringify({ challenges, checks });

test("the reviewer sees every rule of the product, of jobs built or not, and the test of an older rule beside the new one", async () => {
  const m = answers(said({ S1: "J-3#1", M1: "J-3#1", P1: "hold" }));
  const r: any = await review(m.model);
  assert.equal(r.ok, true, JSON.stringify(r));
  const p = m.prompts[0]!;
  assert.match(p, /J-1#1 \(not built yet\): A ball travelling at 70°/);
  assert.match(p, /J-2#1 \(not built yet\): A sound plays/);
  assert.match(p, /P1 J-3#1 "No ball ever travels at more than 45°[^"]*" beside J-1#1/);
  assert.match(p, /startBallAt\(page, 70\)/);
  assert.doesNotMatch(p, /somethingElse/);
  assert.ok(p.includes(REVIEWER_CHECKLIST_RULES));
  assert.match(REVIEWER_CHECKLIST_RULES, /Go through the test's own steps/);
  assert.match(REVIEWER_CHECKLIST_RULES, /What one of them covers is not missing/);
});

test("code pairs each new rule with the older rules like it, first those that give another amount in the same unit", () => {
  const rule = (id: string, text: string, more = {}) => ({ id, job: id.split("#")[0]!, text, ...more }) as any;
  const limit = rule("J-9#1", "No ball travels at more than 45° from straight up");
  const others = [rule("J-1#1", "A ball at 45° from straight up travels to the left"), rule("J-1#2", "A ball at 70° from straight up travels to the left"), rule("J-2#1", "A sound plays when a life is lost")];
  assert.deepEqual(pairsToCompare([limit], others).map((p) => p.other.id), ["J-1#2", "J-1#1"]);
  assert.deepEqual(pairsToCompare([{ ...limit, replaces: ["J-1#2"] }], others).map((p) => p.other.id), ["J-1#1"], "what it replaces is decided already");
  const many = Array.from({ length: 6 }, (_, i) => rule(`J-9#${i + 1}`, `The ball number${"abcdef"[i]} travels at 45° from straight up`));
  assert.equal(new Set(pairsToCompare(many, others, 6).map((p) => p.by.id)).size, 6, "a limit leaves no rule without its closest pair");
});

test("a clash and a missing entry become challenges, and an item left out twice is no review", async () => {
  const both = answers(said({ S1: "missing J-3: an obstacle appears on a ball", M1: "J-3#1", P1: "clash: a ball at 70° is steeper than 45°" }));
  const r: any = await review(both.model);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.challenges.map((c: any) => [c.job, c.criterion]), [["J-3", undefined], ["J-3", 1]]);
  assert.match(r.challenges[0].missing, /An obstacle may appear where a ball is/);
  assert.match(r.challenges[1].missing, /J-3#1 and J-1#1 cannot both hold/);

  const later = answers(said({ S1: "J-3#1", M1: "J-77#1", P1: "looks fine" }), said({ M1: "nothing to test: a name only", P1: "hold" }));
  const mended: any = await review(later.model);
  assert.deepEqual([mended.ok, mended.items, mended.challenges, later.prompts.length], [true, 3, [], 2]);
  assert.match(later.prompts[1]!, /M1 Ball angle/);
  assert.doesNotMatch(later.prompts[1]!, /\nS1 /);

  const never: any = await review(answers(said({ S1: "J-3#1", M1: "J-3#1" })).model);
  assert.deepEqual([never.ok, never.reason], [false, "bad_review"]);
  assert.match(never.detail, /P1/);
});

test("a plan names the rule that checks each entry of the map, or is refused and mended", async () => {
  const plan = (criteria: string[], covers?: unknown) => JSON.stringify({ repository: GAME, prd: { id: "PRD-001", title: "Game" }, jobs: [{ id: "J-1", title: "Angle", criteria, requires: [], anchors: ["src/"] }], ...(covers === undefined ? {} : { covers }) });
  const ONTO = "An obstacle that appears on a ball turns it [subject: obstacle on ball; serves 1]";
  const ask = async (...texts: string[]) => {
    const m = answers(...texts);
    const r: any = await proposeJobs({ intentId: "I", outcome: { file: "outcomes/game.md", text: OUTCOME }, factoryRepository: "acme/factory", granted: [GAME], readGraph: async () => undefined, call: m.model, marker: "M".repeat(32), planning: { index: [], read: async () => undefined, reads: [], refused: [] }, covers: true } as any);
    return { r, prompts: m.prompts };
  };
  const good = await ask(plan([NEW]), plan([NEW, ONTO], { M1: "J-1#1", S1: "J-1#2" }));
  assert.equal(good.r.ok, true, JSON.stringify(good.r));
  assert.ok(good.prompts[0]!.includes(PRODUCT_OWNER_COVER_RULES));
  assert.ok(good.prompts[1]!.includes(COVER_RETRY_RULES));
  assert.match(good.prompts[1]!, /covers names no criterion for S1 \(An obstacle may appear/);
  assert.doesNotMatch(JSON.stringify(good.r.patch), /covers/);
  const bad = await ask(plan([NEW], { M1: "J-1#1", S1: "J-1#2" }));
  assert.deepEqual([bad.r.ok, bad.r.reason], [false, "bad_proposal"], "it names a criterion that does not exist");
});

test("the reviewer's exam is graded by code: what it found, missed, and raised besides", () => {
  const cases = readCases(readFileSync(new URL("../../verification/review-exam.json", import.meta.url), "utf8"));
  assert.ok(cases.some((c) => c.faults.length >= 7) && cases.some((c) => c.faults.length === 0), "one plan with known faults, one whose faults were mended");
  const exam = { name: "x", faults: [{ id: "old", what: "70 beside 45", jobs: ["J-3"], says: ["J-1#1\\b.*70"] }, { id: "gap", what: "no rule", jobs: ["J-3"], says: ["appears"] }] };
  const r = grade(exam, [{ job: "J-3", missing: "beside J-1#1", why: "it says 70°" }, { job: "J-4", missing: "it appears", why: "other job" }]);
  assert.deepEqual([r.found, r.missed.map((f) => f.id), r.others.length], [["old"], ["gap"], 1]);
  assert.match(examReport([{ ...r, costUsd: 0.4 }]).join("\n"), /found 1 of 2 known fault\(s\), raised 1 other\(s\), \$0\.40\n  missed gap: no rule/);
  assert.throws(() => readCases('[{"name":"x","commit":"main","faults":[]}]'), /whole commit/);
  assert.equal(checklist(OUTCOME, [], []).length, 2);
});
