// J-191 (ADR-0044 point 4, ADR-0016): the product owner in the console sees the constraints every product must keep, as
// the product owner's paid run does, so a conflict is found while the outcome is still being written.
//   src/console/constraints.ts  githubConstraints({ fetch, factoryRepository }): the in-force requirements and the ADRs that
//                               bind products, from the factory's main, without a credential
//   src/console/chat.ts         chat and firstCallBytes gain constraints?: the list, or "unreadable"
//   src/console/front.ts        FrontDeps gains constraints?
// No network. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { chat, firstCallBytes } from "../../src/console/chat.ts";
import { githubConstraints } from "../../src/console/constraints.ts";
import { constraintLines, factoryConstraints } from "../../src/planning/constraints.ts";

const ROOT = new URL("../../", import.meta.url);
const RULE = { id: "ER-009", title: "Nothing public", text: "No endpoint is open to the internet." };

async function told(constraints?: any): Promise<string> {
  let system = "";
  const model = (input: any) => { system = input.system.map((s: any) => s.text).join(""); return (async function* () { yield { messageStop: { stopReason: "end_turn" } }; })(); };
  await chat({ project: "acme/game", ...(constraints === undefined ? {} : { constraints }), text: "A card game", drafts: { get: async () => undefined, put: async () => {} }, model, modelId: "m", write: () => {}, now: new Date("2026-12-27T12:00:00Z"), newId: () => "d", log: () => {} });
  return system;
}

test("the chat's instructions hold each constraint, and say to name the one an outcome would break", async () => {
  const system = await told([RULE]);
  assert.ok(system.includes("ER-009 Nothing public: No endpoint is open to the internet."));
  assert.match(system, /name the requirement by its ID/);
  assert.match(system, /Do not write a Done when line for them/);
});

test("if the constraints cannot be read, the chat is told to say so", async () => {
  assert.match(await told("unreadable"), /could not be read/);
  assert.doesNotMatch(await told([RULE]), /could not be read/);
});

test("the constraints count in what a message may cost", () => {
  const o = { conversation: [], text: "A card game", project: "acme/game" };
  assert.ok(firstCallBytes({ ...o, constraints: [RULE] }) >= firstCallBytes(o) + RULE.text.length);
});

test("the console reads the same constraints as the paid run, from the factory's main and without a credential", async () => {
  const files = new Map<string, string>();
  for (const f of readdirSync(new URL("adr/", ROOT))) files.set(`adr/${f}`, readFileSync(new URL(`adr/${f}`, ROOT), "utf8"));
  for (const d of readdirSync(new URL("enterprise/", ROOT), { withFileTypes: true })) if (d.isDirectory()) files.set(`enterprise/${d.name}/requirement.json`, readFileSync(new URL(`enterprise/${d.name}/requirement.json`, ROOT), "utf8"));
  files.set("enterprise/ER-900/requirement.json", JSON.stringify({ id: "ER-900", title: "A draft", owner: "o", scope: "every-job", status: "draft", statement: "Not yet." }));
  const read = githubConstraints({ factoryRepository: "acme/factory", fetch: async (url: string, init: any) => {
    assert.ok(url.includes("acme/factory"));
    assert.ok(!Object.keys(init.headers ?? {}).some((h) => h.toLowerCase() === "authorization"));
    if (url.includes("/git/trees/")) return { ok: true, status: 200, json: async () => ({ tree: [...files.keys()].map((path) => ({ path, sha: `sha-${path}` })) }) };
    return { ok: true, status: 200, text: async () => files.get(url.split("/main/")[1]!) };
  } });
  assert.deepEqual(constraintLines(await read()), constraintLines(factoryConstraints(ROOT)));
});

test("a factory that cannot be read gives an error, not an empty list", async () => {
  await assert.rejects(githubConstraints({ factoryRepository: "acme/factory", fetch: async () => ({ ok: false, status: 500 }) })());
});
