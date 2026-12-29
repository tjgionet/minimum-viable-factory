// J-230 (ADR-0042, ADR-0029): a plan refused for its form is mended, not lost. Found with Pong v3
// (https://github.com/tjgionet/minimum-viable-factory/actions/runs/52428559205): one plan lacked two fields of a job, and three
// revisions in a row held a criterion over 500 characters, a limit neither agent had been told of.
//   src/product-owner/product-owner.ts  CRITERION_FORM_RULES, told to both; FORM_RETRY_RULES; proposeJobs
//   src/product-owner/revise.ts         reviseJobs
//   One more answer after a refusal for form, and a second one only after a different refusal.
// No network. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { CRITERION_FORM_RULES, FORM_RETRY_RULES, MAX_CRITERION, proposeJobs } from "../../src/product-owner/product-owner.ts";
import { reviseJobs } from "../../src/product-owner/revise.ts";

const TAG = " [subject: ball; serves 1]", LONG = `${"x".repeat(MAX_CRITERION)}${TAG}`, GAME = "acme/game";
const OUTCOME = { file: "outcomes/game.md", text: `# Game\n\nPersonas: a child\nRepository: ${GAME}\n\nA game.\n\n## Done when\n- The ball moves\n` };
const PRD = { path: "prd/PRD-001-game.md", text: `# PRD-001: Game\n\n## Done when\n- The ball moves\n\n## Jobs\n\n### J-1 Ball\nRequires: none. Anchors: \`src/\`.\n\n- The ball moves${TAG}\n` };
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
const agents = {
  "the product owner": {
    good: (c = `The ball moves${TAG}`) => JSON.stringify({ repository: GAME, prd: { id: "PRD-001", title: "Game" }, jobs: [{ id: "J-1", title: "Ball", criteria: [c], requires: [], anchors: ["src/"] }] }),
    short: JSON.stringify({ repository: GAME, prd: { id: "PRD-001", title: "Game" }, jobs: [{ id: "J-1", title: "Ball", criteria: [`The ball moves${TAG}`] }] }),
    names: /job 1 must have exactly id, title, criteria, requires and anchors/,
    run: (call: any) => proposeJobs({ intentId: "I", outcome: OUTCOME, factoryRepository: "acme/factory", granted: [GAME], readGraph: async () => undefined, call, marker: "M".repeat(32), planning } as any),
  },
  "the reviser": {
    good: (c = `The ball falls${TAG}`) => JSON.stringify({ jobs: [{ id: "J-1", criteria: [c] }] }),
    short: JSON.stringify({ jobs: [{ id: "J-1" }] }),
    names: /job 1 leaves out criteria/,
    run: (call: any) => reviseJobs({ intentId: "I", outcome: OUTCOME, repository: GAME, prd: PRD, challenges: [{ id: "c", job: "J-1", missing: "m", why: "w" }], proven: [], call, marker: "M".repeat(32), planning }),
  },
};

for (const [who, a] of Object.entries(agents)) {
  const go = async (...answers: string[]) => { const m = model(answers); return { result: await a.run(m.call), prompts: m.prompts }; };

  test(`${who} is told how long a criterion may be, and mends one that is longer`, async () => {
    assert.ok(CRITERION_FORM_RULES.includes(String(MAX_CRITERION)));
    const r = await go(a.good(LONG), a.good());
    assert.ok(r.result.ok, JSON.stringify(r.result));
    assert.equal(r.prompts.length, 2);
    assert.ok(r.prompts[0]!.includes(CRITERION_FORM_RULES) && !r.prompts[0]!.includes(FORM_RETRY_RULES));
    assert.ok(r.prompts[1]!.includes(FORM_RETRY_RULES) && r.prompts[1]!.includes(LONG), "its refused answer is shown");
    assert.ok(r.prompts[1]!.includes(`J-1#1 has ${LONG.length} characters`), "the refusal says which criterion, and how long it is");
  });

  test(`${who} mends an answer that lacks a field`, async () => {
    const r = await go(a.short, a.good());
    assert.ok(r.result.ok, JSON.stringify(r.result));
    assert.match(r.prompts[1]!, a.names);
  });

  test(`${who} gets a second correction only for another refusal`, async () => {
    const other = await go(a.short, a.good(LONG), a.good());
    assert.deepEqual([other.result.ok, other.prompts.length], [true, 3]);
    const same = await go(a.short);
    assert.deepEqual([same.result.ok, same.prompts.length], [false, 2]);
    const three = await go(a.short, a.good(LONG), "not JSON", a.good());
    assert.deepEqual([three.result.ok, three.prompts.length], [false, 3]);
  });
}

test("a refusal that is not about form still stands", async () => {
  const m = model([JSON.stringify({ jobs: [{ id: "J-2", criteria: [`The ball falls${TAG}`] }] })]);
  const r = await agents["the reviser"].run(m.call);
  assert.deepEqual([r.ok, m.prompts.length], [false, 1]);
  const more = model([JSON.stringify({ jobs: [{ id: "J-1", criteria: [`The ball falls${TAG}`], title: "Another" }] })]);
  assert.deepEqual([(await agents["the reviser"].run(more.call)).ok, more.prompts.length], [false, 1], "it may change criteria only");
});
