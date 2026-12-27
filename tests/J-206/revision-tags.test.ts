// J-206 (ADR-0045, ADR-0029): the reviser is told how a criterion names its outcome lines, and may answer once more. Found with
// Pong (https://github.com/tjgionet/minimum-viable-factory/actions/runs/52130842344): J-195 refuses a revision that drops the tags, but
// the reviser was never told of them, and its whole revision of nine jobs was lost.
//   src/product-owner/revise.ts  reviseJobs: REVISER_TAG_RULES where the PRD names its lines; one more answer, shown the
//                                refusal, when a tag is refused, and no other refusal
// No network. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { REVISER_TAG_RULES, reviseJobs } from "../../src/product-owner/revise.ts";

const TAG = " [subject: ball; serves 1]";
const PRD = `# PRD-001: Game\n\n## Done when\n- The ball moves\n\n## Jobs\n\n### J-1 Ball\nRequires: none. Anchors: \`src/\`.\n\n- The ball moves${TAG}\n`;
const OUTCOME = "# Game\n\nPersonas: a child\nRepository: acme/game\n\nA game.\n\n## Done when\n- The ball moves\n";
const answer = (...criteria: string[]) => JSON.stringify({ jobs: [{ id: "J-1", criteria }] });

async function revise(answers: string[], o: { prd?: string; planning?: boolean } = {}) {
  const prompts: string[] = [];
  const call: any = async (r: any) => {
    prompts.push(r.prompt);
    const text = answers[Math.min(prompts.length, answers.length) - 1]!;
    const tool = r.tools?.find((t: any) => t.name !== "read_files");
    return { output: tool ? "" : text, calls: tool ? [{ id: `a${prompts.length}`, name: tool.name, input: { text } }] : [], tokens: 1, costUsd: 0.001 };
  };
  const result = await reviseJobs({
    intentId: "I", outcome: { file: "outcomes/game.md", text: OUTCOME }, repository: "acme/game", prd: { path: "prd/PRD-001-game.md", text: o.prd ?? PRD },
    challenges: [{ id: "c", job: "J-1", missing: "m", why: "w" }], proven: [], call, marker: "M".repeat(32),
    ...(o.planning ? { planning: { index: [], read: async () => undefined, reads: [], refused: [] } as any } : {}),
  });
  return { result, prompts };
}

for (const planning of [false, true]) {
  test(`the reviser is told the tag's form, and a revision without it gets one more answer (${planning ? "reading locked tests" : "one call"})`, async () => {
    const mended = await revise([answer("The ball falls"), answer(`The ball falls${TAG}`)], { planning });
    assert.ok(mended.result.ok, JSON.stringify(mended.result));
    assert.equal(mended.prompts.length, 2);
    assert.ok(mended.prompts[0]!.includes(REVISER_TAG_RULES));
    assert.match(REVISER_TAG_RULES, /\[subject: <a few lowercase words>; serves N\]/);
    assert.match(mended.prompts[1]!, /names no outcome line it serves/);
    assert.ok(mended.prompts[1]!.includes("The ball falls"), "its previous answer is shown");
    const twice = await revise([answer("The ball falls")], { planning });
    assert.deepEqual([twice.result.ok, twice.prompts.length], [false, 2]);
  });
}

test("no other refusal is answered again, and a PRD that names no lines is revised as before", async () => {
  assert.equal((await revise([answer(`The ball moves${TAG}`)])).prompts.length, 1, "unchanged criteria");
  const plain = await revise([answer("The ball falls")], { prd: PRD.replace(TAG, "") });
  assert.ok(plain.result.ok);
  assert.ok(plain.prompts.length === 1 && !plain.prompts[0]!.includes(REVISER_TAG_RULES));
});
