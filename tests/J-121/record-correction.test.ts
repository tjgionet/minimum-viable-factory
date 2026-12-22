// J-121 (ADR-0038), an agent change (ADR-0029): a refused recording is shown to the design reviewer once, with the
// reason, and it records again; the reason names the finding and the field; the instructions state the limits.
// Why: live design review run 51110658782 lost J-21's whole review ($0.31, four turns) to one finding that broke the
// format check on the last turn, with no way to correct it, and a refusal that did not say which finding or field.
//   src/reviewer/design-review.ts reviewDesignByRetrieval:
//   - A recording that checkCitedFindings refuses, the first time, is answered in that turn with an error result
//     carrying the reason, and the reviewer gets one more turn, forced to record (also after the last regular turn).
//     A second refused recording refuses the review.
//   - The refusal's detail names the finding ("finding <n>") and what is wrong with it.
//   - DESIGN_RETRIEVAL_INSTRUCTIONS state the one-line limit of MAX_FIELD (500) characters and MAX_FINDINGS.
// No network calls: the model is a script. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { CITED_FINDINGS_TOOL, DESIGN_RETRIEVAL_INSTRUCTIONS, DESIGN_REVIEW_REFUSALS, REVIEW_TURNS, reviewDesignByRetrieval, VIEW_SCREENSHOTS_TOOL } from "../../src/reviewer/design-review.ts";
import type { ModelRequest, ModelResponse, ToolCall } from "../../src/run/run.ts";
import { png } from "../J-109/fixture.ts";

const A = "test-results/J-21-invite-J-21-hand-phone/test-finished-1.png";
const INDEX = [{ name: A, job: "J-21", copies: 1 }];
const call = (name: string, input: Record<string, unknown>, id: string): ToolCall => ({ id, name, input });
const good = { what: "The hand is small", why: "A child may miss it", screenshots: [A] };
const long = { what: "x".repeat(501), why: "too long", screenshots: [A] };

function script(replies: ToolCall[][]) {
  const requests: ModelRequest[] = [];
  let i = 0;
  const run = () => reviewDesignByRetrieval({
    intentId: "design:x:J-21", job: { id: "J-21", title: "Invite", criteria: ["A hand invites the child"] },
    outcome: { file: "outcomes/t.md", text: "# T\n\nPersonas: young children\n" }, index: INDEX, mustKnow: [],
    view: (names) => names.map((n) => ({ name: n, bytes: png(2, 2) })),
    call: async (r): Promise<ModelResponse> => { requests.push(structuredClone(r)); return { output: "", calls: replies[i++] ?? [], tokens: 10, costUsd: 0.001 }; },
  });
  return { run, requests };
}

test("a refused recording on the last turn is shown with its reason, and a corrected one is kept", async () => {
  const views = Array.from({ length: REVIEW_TURNS - 1 }, (_, k) => [call(VIEW_SCREENSHOTS_TOOL.name, { names: [A] }, `v${k}`)]);
  const s = script([...views, [call(CITED_FINDINGS_TOOL.name, { findings: [good, long] }, "bad")], [call(CITED_FINDINGS_TOOL.name, { findings: [good] }, "ok")]]);
  const r = await s.run();
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepEqual(r.findings.map((f) => f.what), ["The hand is small"]);
  assert.equal(s.requests.length, REVIEW_TURNS + 1);
  const correction = s.requests[REVIEW_TURNS]!;
  assert.equal(correction.choice, CITED_FINDINGS_TOOL.name, "the extra turn is forced to record");
  const shown = correction.turns!.at(-1)!.results[0]!;
  assert.equal(shown.id, "bad");
  assert.equal(shown.error, true);
  assert.match(shown.text, /finding 2/);
  assert.match(shown.text, /501 characters/);
});

test("a refused recording before the last turn is corrected in the next turn too", async () => {
  const s = script([
    [call(VIEW_SCREENSHOTS_TOOL.name, { names: [A] }, "v")],
    [call(CITED_FINDINGS_TOOL.name, { findings: [{ ...good, screenshots: [] }] }, "bad")],
    [call(CITED_FINDINGS_TOOL.name, { findings: [good] }, "ok")],
  ]);
  const r = await s.run();
  assert.ok(r.ok, JSON.stringify(r));
  assert.equal(s.requests.length, 3);
  assert.match(s.requests[2]!.turns!.at(-1)!.results[0]!.text, /finding 1 does not/);
});

test("a second refused recording refuses the review, and its detail names the finding and the field", async () => {
  const s = script([
    [call(VIEW_SCREENSHOTS_TOOL.name, { names: [A] }, "v")],
    [call(CITED_FINDINGS_TOOL.name, { findings: [long] }, "bad1")],
    [call(CITED_FINDINGS_TOOL.name, { findings: [good, { ...good, why: "two\nlines" }] }, "bad2")],
  ]);
  const r = await s.run();
  assert.equal(!r.ok && r.reason, DESIGN_REVIEW_REFUSALS.badOutput);
  assert.match(!r.ok ? r.detail : "", /finding 2 its why is empty or has a line break/);
  assert.equal(s.requests.length, 3);
});

test("the instructions state the limits a recording is checked against", () => {
  assert.match(DESIGN_RETRIEVAL_INSTRUCTIONS, /500 characters/);
  assert.match(DESIGN_RETRIEVAL_INSTRUCTIONS, /no line breaks/);
  assert.match(DESIGN_RETRIEVAL_INSTRUCTIONS, /at most 10 findings/);
});
