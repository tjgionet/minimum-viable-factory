// J-178 (ADR-0029): the chat's instructions say which project the owner chose, and not to ask for its repository.
// Without it the model asks for a repository the owner has already chosen, and learns the right one only when its draft is
// refused (tests/J-178/views-and-projects.test.ts). Without a project the instructions are as they were.
// No network. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { chat } from "../../src/console/chat.ts";

async function told(project?: string): Promise<string> {
  let system = "";
  const model = (input: any) => { system = input.system.map((s: any) => s.text).join(""); return (async function* () { yield { messageStop: { stopReason: "end_turn" } }; })(); };
  await chat({ ...(project === undefined ? {} : { project }), text: "A card game", drafts: { get: async () => undefined, put: async () => {} }, model, modelId: "m", write: () => {}, now: new Date("2026-12-26T12:00:00Z"), newId: () => "d", log: () => {} });
  return system;
}

test("the chat's instructions name the chosen project and say not to ask for its repository", async () => {
  const without = await told();
  const system = await told("acme/game");
  assert.ok(system.startsWith(without), "the rest of the instructions is unchanged");
  assert.match(system.slice(without.length), /Repository: acme\/game/);
  assert.match(system.slice(without.length), /do not ask for the repository/i);
});
