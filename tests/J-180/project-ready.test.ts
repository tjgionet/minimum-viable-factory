// J-180 (ADR-0049 point 6; SETUP.md 5.3 and 5.4): what a project's repository still needs, and no paid run before it has it.
//   src/run/project-steps.ts   projectSteps({ fetch, repository, token?, gateApp? }) -> [{ id, done }] in the order they are
//     done. done is undefined when GitHub does not say: where an app is installed is not public, so without gateApp it is known
//     only once the records branch, which only the gate app creates, is there.
//   src/gate/product-ready-cli.ts   the ready job of product-owner.yml, a project's first paid run, in factory-gate
// GitHub is faked. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { projectSteps } from "../../src/run/project-steps.ts";

const rules = (...types: string[]) => types.map((type) => ({ type }));
const READY: Record<string, unknown> = {
  "": { private: false }, "/contents/.github/workflows/ci.yml?ref=main": { type: "file" },
  "/rules/branches/main": rules("deletion", "non_fast_forward", "pull_request"),
  "/rules/branches/factory-state": rules("creation", "update", "deletion", "non_fast_forward"),
};
async function steps(answers: Record<string, unknown>, o: { gateApp?: boolean } = {}) {
  const fetch = async (url: string, init: any) => {
    const base = "https://api.github.com/repos/acme/game";
    assert.ok(url.startsWith(base) && (init.method ?? "GET") === "GET", url);
    const a = answers[url.slice(base.length)];
    return a === 500 ? { ok: false, status: 500 } : a === undefined ? { ok: false, status: 404 } : { ok: true, status: 200, json: async () => a };
  };
  return (await projectSteps({ fetch, repository: "acme/game", ...o })).map((s) => [s.id, s.done]);
}

test("each step is done only when GitHub shows it", async () => {
  const ids = ["repository", "starter-files", "main-protected", "gate-app", "records-protected"];
  assert.deepEqual(await steps(READY, { gateApp: true }), ids.map((id) => [id, true]));
  assert.deepEqual(await steps({}, { gateApp: false }), ids.map((id) => [id, false]));
  assert.deepEqual((await steps({ ...READY, "": { private: true } }))[0], ["repository", false], "the factory's console reads public repositories only");
  for (const [path, id, partial] of [
    ["/contents/.github/workflows/ci.yml?ref=main", "starter-files", undefined], ["/rules/branches/main", "main-protected", rules("deletion", "non_fast_forward")],
    ["/rules/branches/factory-state", "records-protected", rules("deletion", "update", "non_fast_forward")],
  ] as const) assert.deepEqual((await steps({ ...READY, [path]: partial }, { gateApp: true })).filter(([, done]) => done !== true), [[id, false]]);
});

test("whether the gate app is installed is not guessed, and an answer GitHub does not give is an error", async () => {
  const app = async (a: Record<string, unknown>, o = {}) => (await steps(a, o)).find(([id]) => id === "gate-app")![1];
  assert.equal(await app(READY), undefined);
  assert.equal(await app({ ...READY, "/branches/factory-state": { name: "factory-state" } }), true);
  assert.equal(await app({ ...READY, "/branches/factory-state": { name: "factory-state" } }, { gateApp: false }), false, "what the gate knows decides");
  await assert.rejects(steps({ ...READY, "/rules/branches/main": 500 }));
});

test("a project's first paid run waits for the check of its setup, which can reach no model", () => {
  const text = readFileSync(new URL("../../.github/workflows/product-owner.yml", import.meta.url), "utf8");
  const job = (name: string) => { const at = text.indexOf(`\n  ${name}:\n`); assert.ok(at > 0, name); return text.slice(at + 1).split(/\n(?=  [a-z-]+:\n)/)[0]!; };
  assert.match(job("propose"), /^    needs: ready$/m);
  const ready = job("ready");
  assert.match(ready, /environment: factory-gate/);
  assert.match(ready, /run: node src\/gate\/product-ready-cli\.ts/);
  assert.match(ready, /github\.actor == github\.repository_owner/);
  assert.doesNotMatch(ready, /factory-agents|MODEL_ID|write$(?<!id-token: write)/m);
  const cli = readFileSync(new URL("../../src/gate/product-ready-cli.ts", import.meta.url), "utf8");
  assert.match(cli, /s\.done !== true/, "a step that is not known to be done stops the run");
});
