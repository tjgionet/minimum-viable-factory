// J-192 (ADR-0029): the chat is told that a change to an approved outcome is saved from the same conversation, under the
// same name. It told Pong's owner to reload the page and start again.
// Locked once merged: an implementation pull request may not change it (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { chat } from "../../src/console/chat.ts";

test("the chat saves a change to an approved outcome from the same conversation, and the console names the version", async () => {
  let system = "";
  await chat({
    drafts: { async get() { return undefined; }, async put() {} } as any, text: "Change it", now: new Date("2026-12-28T12:00:00Z"), newId: () => "3f2b8c1e-9a4d-4e2f-8b6a-1c2d3e4f5a6b",
    modelId: "m", log: () => {}, onText: () => {}, write: () => {},
    model: ((i: any) => { system = JSON.stringify(i.system); return (async function* () { yield { messageStop: { stopReason: "end_turn" } }; })(); }) as any,
  } as any);
  assert.match(system, /save the whole outcome again under the name you used before/);
  assert.match(system, /the console gives it that name/);
  assert.match(system, /need not reload the page or start a new conversation/);
});
