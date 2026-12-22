// J-121 (ADR-0038; kit SPEC E11): one design review by retrieval. The brief and the index are pushed; the reviewer
// views the screenshots it chooses and records findings that cite them. Code checks every name and caps the work.
//   src/reviewer/design-review.ts
//     REVIEW_TURNS = 4; VIEWS_PER_TURN = 8; MAX_MUST_KNOW = 30
//     VIEW_SCREENSHOTS_TOOL (view_screenshots, { names: string[] }, strict);
//     CITED_FINDINGS_TOOL (record_findings, { findings: [{ what, why, screenshots: string[] }] }, strict)
//     reviewDesignByRetrieval({ intentId, job, outcome, index, mustKnow, view, call, marker? })
//       -> { ok: true, findings: [{ job, what, why }], viewed, used } | { ok: false, reason, detail }
//   - No images are pushed: the prompt holds the outcome, the job, the must-know reasons (when any) and one index line
//     per screenshot, inside marked blocks. Each turn offers both tools; choice "any", and "record_findings" on the
//     last turn. Recording ends the review.
//   - A view of names all in the index, 1 to VIEWS_PER_TURN in that turn, unpacks them (view(names)) and answers with
//     their images, in the order asked; any name outside the index, or too many, is refused in that call's result
//     (error), with nothing unpacked. viewed: the names viewed, in order, once each.
//   - Each finding cites at least one screenshot, only ones viewed; used: the names cited, once each. Otherwise, or
//     with an empty index (no call made), a refusal (bad_output, no_screenshots).
// No network calls: the model is a script. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { CITED_FINDINGS_TOOL, DESIGN_REVIEW_REFUSALS, REVIEW_TURNS, reviewDesignByRetrieval, VIEW_SCREENSHOTS_TOOL, VIEWS_PER_TURN } from "../../src/reviewer/design-review.ts";
import type { ModelRequest, ModelResponse, ToolCall } from "../../src/run/run.ts";
import { png } from "../J-109/fixture.ts";

const A = "test-results/J-5-result-J-5-win-phone/test-finished-1.png";
const B = "test-results/J-5-result-J-5-loss-phone/test-finished-1.png";
const C = "test-results/J-4-bot-J-4-move-phone/test-finished-1.png";
const BYTES: Record<string, Uint8Array> = { [A]: png(2, 2, [0, 200, 0]), [B]: png(2, 2, [200, 0, 0]), [C]: png(2, 2, [0, 0, 200]) };
const INDEX = [{ name: A, job: "J-5", copies: 2 }, { name: B, job: "J-5", copies: 1 }, { name: C, job: "J-4", copies: 1 }];
const JOB = { id: "J-5", title: "Announce the result", criteria: ["The child winning displays a clear win message"] };
const OUTCOME = { file: "outcomes/tic-tac-toe.md", text: "# Tic Tac Toe\n\nPersonas: young children (around age 5)\n" };
const call = (name: string, input: Record<string, unknown>, id = `c-${name}-${Math.random()}`): ToolCall => ({ id, name, input });
const finding = (what: string, screenshots: string[]) => ({ what, why: "A five-year-old cannot read it", screenshots });

function script(replies: ToolCall[][]) {
  const requests: ModelRequest[] = [];
  const views: string[][] = [];
  let i = 0;
  const run = (o: { index?: typeof INDEX; mustKnow?: string[] } = {}) => reviewDesignByRetrieval({
    intentId: "design:x:J-5", job: JOB, outcome: OUTCOME, index: o.index ?? INDEX, mustKnow: o.mustKnow ?? [],
    view: (names) => { views.push([...names]); return names.map((n) => ({ name: n, bytes: BYTES[n]! })); },
    call: async (r): Promise<ModelResponse> => { requests.push(structuredClone(r)); return { output: "", calls: replies[i++] ?? [], tokens: 100, costUsd: 0.001 }; },
  });
  return { run, requests, views };
}

test("views the screenshots it asks for, then records findings that cite them", async () => {
  const s = script([
    [call(VIEW_SCREENSHOTS_TOOL.name, { names: [B, A] }, "v1")],
    [call(CITED_FINDINGS_TOOL.name, { findings: [finding("The win message is only words", [A])] })],
  ]);
  const r = await s.run({ mustKnow: ['J-5: "Play Again is green" was dismissed: the button is J-13\'s'] });
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepEqual(r.findings, [{ job: "J-5", what: "The win message is only words", why: "A five-year-old cannot read it" }]);
  assert.deepEqual(r.viewed, [B, A]);
  assert.deepEqual(r.used, [A]);
  assert.deepEqual(s.views, [[B, A]], "only what was asked for is unpacked");

  const [first, second] = s.requests;
  assert.equal(first!.images, undefined, "no image is pushed");
  assert.deepEqual(first!.tools!.map((t) => t.name), [VIEW_SCREENSHOTS_TOOL.name, CITED_FINDINGS_TOOL.name]);
  assert.equal(first!.choice, "any");
  for (const n of [A, B, C]) assert.ok(first!.prompt.includes(n), `the index lists ${n}`);
  assert.ok(first!.prompt.includes("The child winning displays a clear win message"));
  assert.ok(first!.prompt.includes("the button is J-13's"), "the must-know reasons are in the brief");
  const result = second!.turns![0]!.results[0]!;
  assert.equal(result.id, "v1");
  assert.equal(result.error, undefined);
  assert.deepEqual(result.images!.map((i) => Buffer.from(i.bytes)), [Buffer.from(BYTES[B]!), Buffer.from(BYTES[A]!)], "in the order asked");
});

test("a name outside the index, or too many in one turn, is refused in the result and nothing is unpacked", async () => {
  const many = Array.from({ length: VIEWS_PER_TURN + 1 }, (_, k) => `test-results/J-5-x-${k}/a.png`);
  const s = script([
    [call(VIEW_SCREENSHOTS_TOOL.name, { names: [A, "src/main.ts"] }, "out"), call(VIEW_SCREENSHOTS_TOOL.name, { names: many }, "many")],
    [call(CITED_FINDINGS_TOOL.name, { findings: [] })],
  ]);
  const r = await s.run({ index: [...INDEX, ...many.map((n) => ({ name: n, job: "J-5", copies: 1 }))] });
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepEqual(s.views, []);
  const results = s.requests[1]!.turns![0]!.results;
  assert.deepEqual(results.map((x) => [x.id, x.error]), [["out", true], ["many", true]]);
  assert.match(results[0]!.text, /src\/main\.ts/);
  assert.deepEqual(r.viewed, []);
});

test("the last turn must record; a model that keeps viewing is forced to, and one that still does not is refused", async () => {
  const views = Array.from({ length: REVIEW_TURNS - 1 }, () => [call(VIEW_SCREENSHOTS_TOOL.name, { names: [A] })]);
  const ok = script([...views, [call(CITED_FINDINGS_TOOL.name, { findings: [finding("Too pale", [A])] })]]);
  const r = await ok.run();
  assert.ok(r.ok, JSON.stringify(r));
  assert.equal(ok.requests.length, REVIEW_TURNS);
  assert.deepEqual(ok.requests.map((q) => q.choice), [...Array(REVIEW_TURNS - 1).fill("any"), CITED_FINDINGS_TOOL.name]);

  const never = script([...views, [call(VIEW_SCREENSHOTS_TOOL.name, { names: [A] })]]);
  const n = await never.run();
  assert.equal(!n.ok && n.reason, DESIGN_REVIEW_REFUSALS.badOutput);
});

test("a finding must cite a screenshot the reviewer looked at", async () => {
  for (const cited of [[], [B], ["test-results/J-9-nope/a.png"]]) {
    const s = script([[call(VIEW_SCREENSHOTS_TOOL.name, { names: [A] })], [call(CITED_FINDINGS_TOOL.name, { findings: [finding("Hard to see", cited)] })]]);
    const r = await s.run();
    assert.equal(!r.ok && r.reason, DESIGN_REVIEW_REFUSALS.badOutput, JSON.stringify(cited));
  }
});

test("an empty index is no_screenshots, with no model call", async () => {
  const s = script([]);
  const r = await s.run({ index: [] });
  assert.equal(!r.ok && r.reason, DESIGN_REVIEW_REFUSALS.noScreenshots);
  assert.equal(s.requests.length, 0);
});
