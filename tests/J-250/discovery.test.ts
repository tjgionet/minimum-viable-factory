// J-250 (ADR-0058, ADR-0029): in discovery the agent drafts the promises and the owner corrects them. The failure that led to it: the
// factory's own 173 rules, of which 48 protect something its owner cares about (https://github.com/tjgionet/minimum-viable-factory/pull/660).
//   src/console/chat.ts   the conversation's instructions
// No network. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { chat } from "../../src/console/chat.ts";

async function told(): Promise<string> {
  let system = "";
  await chat({ text: "Pong", promised: true, drafts: { get: async () => undefined, put: async () => {} }, modelId: "m", write: () => {}, now: new Date("2026-12-30T12:00:00Z"), newId: () => "d", log: () => {},
    model: (input: any) => { system = input.system.map((s: any) => s.text).join(""); return (async function* () { yield { messageStop: { stopReason: "end_turn" } }; })() as any; } });
  return system;
}
const inOrder = (text: string, parts: RegExp[]) => {
  let at = 0;
  for (const p of parts) {
    const i = text.slice(at).search(p);
    assert.ok(i >= 0, `${p} is not said, or not in this order`);
    at += i;
  }
};

test("[J-250#1] the agent drafts the promises from what the owner said, and the owner corrects them", async () => {
  inOrder(await told(), [/upset to lose/i, /do not have them fill in an empty page/i, /draft the promises yourself, from everything they have said/i, /earlier outcomes promise/i, /say which are your guess/i,
    /which are right, which are wrong and what is missing/i, /their own words as the reason/i, /a guess they do not confirm is not a promise/i]);
});

test("[J-250#2] everything else is sorted: it protects a promise, is only how it works, or holds nothing", async () => {
  inOrder(await told(), [/sort everything else/i, /protects a promise, and which one/i, /only how the product works, and is left to the agents that build it/i, /holds nothing/i, /ask only about the ones you cannot place/i, /nothing the product does today goes without their yes/i]);
});

test("[J-250#3] what is missing is said, on one short page, before a Done when line is written", async () => {
  inOrder(await told(), [/what no promise covers yet/i, /nothing could show to be true/i, /one short page/i, /when they agree, write the Done when lines from it/i, /later changes a promise, show the page again/i, /before you write a Done when line for a new product/i, /Each Done when line is a promise/i, /map its rules with the owner/i]);
});

test("[J-250#4] the map asks the owner one by one only about what touches a promise", async () => {
  inOrder(await told(), [/map its rules with the owner/i, /ask one by one only about what touches a promise/i, /for one yes/i, /only the owner settles an entry/i]);
});
