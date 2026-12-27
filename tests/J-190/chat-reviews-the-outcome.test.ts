// J-190 (ADR-0029): the chat reviews an outcome with the owner before it is approved. The failure that led to it: Pong's
// first outcome (https://github.com/tjgionet/minimum-viable-factory/pull/517) was approved with its keys named two ways,
// a bounce angle at which the ball never comes back, and a computer that never misses and yet gets more accurate. The chat
// had said it was ready. Its second version was then refused, because a file already approved is never replaced.
// The tests read the instructions, not a model's reply. No network. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { chat } from "../../src/console/chat.ts";

async function told(): Promise<string> {
  let system = "";
  const model = (input: any) => { system = input.system.map((s: any) => s.text).join(""); return (async function* () { yield { messageStop: { stopReason: "end_turn" } }; })(); };
  await chat({ text: "A card game", drafts: { get: async () => undefined, put: async () => {} }, model, modelId: "m", write: () => {}, now: new Date("2026-12-27T12:00:00Z"), newId: () => "d", log: () => {} });
  return system;
}

test("the chat is told to review every draft, and every change to it, as an agent that cannot ask would read it", async () => {
  const system = await told();
  assert.match(system, /Review the outcome each time you save it, a small change included/);
  assert.match(system, /literally, with nobody to ask/);
});

test("the review looks for contradictions, two readings, extremes, what cannot be checked, and what is missing", async () => {
  const system = await told();
  for (const kind of ["Contradiction", "Two readings", "Extremes", "Not checkable", "Missing"]) assert.match(system, new RegExp(`^- ${kind}: `, "m"));
  assert.match(system, /how it ends, and what the person then sees, in each case/);
});

test("the owner is told each finding with a suggested fix, decides it, and is told when there is none", async () => {
  const system = await told();
  assert.match(system, /what is wrong, why it matters, and the fix you suggest/);
  assert.match(system, /Never settle one silently/);
  assert.match(system, /Do not call the outcome ready while a finding is open/);
  assert.match(system, /If you find nothing, say so in one line\. Do not invent findings/);
});

test("the chat is told that a change to an approved outcome is a new file, in a new conversation", async () => {
  const system = await told();
  assert.match(system, /An approved outcome is never replaced/);
  assert.match(system, /outcomes\/<name>-v2\.md/);
  assert.match(system, /reload the page/);
});
