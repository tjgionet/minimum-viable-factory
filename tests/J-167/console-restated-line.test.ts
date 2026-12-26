// J-167 (ADR-0029 points 3 and 4, ADR-0045 point 4): the console's product owner does not draft a Done when line that
// only restates earlier outcomes. Tic Tac Toe v2, v5, v6 and v7 each had one, such as "Everything version 4, version 3,
// version 2 and version 1 do still works". The proof check already holds every live criterion, so no criterion may
// serve such a line (J-151): once approved it is unserved, and turns the product's proof red. The agent that plans the
// jobs is told this (src/product-owner/product-owner.ts); the console's, which drafts the outcome, was not.
//   src/console/chat.ts: its instructions say not to write such a line, and why; and that a line may still name one
//     particular earlier result this outcome could break (v8's "the rest of the screen still fits a phone").
// No model is called: these read the instructions the model is sent. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { chat, type Draft, type ModelInput } from "../../src/console/chat.ts";

/** The sentences of the instructions the console sends with an owner's message. */
async function instructions(): Promise<string[]> {
  const sent: ModelInput[] = [];
  await chat({
    text: "Make a version 2", modelId: "m", now: new Date(0), newId: () => "d-1", write: () => {}, log: () => {},
    drafts: { get: async () => undefined, put: async (_: Draft) => {} },
    model: async function* (input) { sent.push(input); yield { messageStop: { stopReason: "end_turn" } }; },
  });
  assert.equal(sent.length, 1);
  return sent[0]!.system.map((s) => s.text).join("\n").split(/(?<=[.:])\s+/);
}

test("the console's agent is told not to write a line that only restates that earlier outcomes still work, and why", async () => {
  const all = await instructions();
  const at = all.findIndex((s) => /\b(?:do not|don't|never)\b/i.test(s) && /earlier outcomes?/i.test(s) && /still works?/i.test(s));
  assert.ok(at >= 0, "one sentence forbids it");
  const rule = all.slice(at, at + 3).join(" ");
  assert.match(rule, /Done when/, "it is about the outcome's lines");
  assert.match(rule, /\bonly\b/, "only a line that says nothing more");
  assert.match(rule, /already (?:checks|holds|proves)/, "the reason: the factory already checks it");
});

test("it may still name one particular earlier result the outcome could break", async () => {
  assert.ok((await instructions()).some((s) => /\bmay\b/.test(s) && /particular/.test(s) && /could break/.test(s)));
});

test("the instruction holds for any product: it names none", async () => {
  assert.doesNotMatch((await instructions()).join(" "), /tic.?tac.?toe|\bgame\b|\bversion [0-9]/i);
});
