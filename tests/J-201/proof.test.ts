// J-201: The proof query decides proven (PRD-002, kit SPEC section 7).
// Runs the GraphStore contract suite against every store the factory has, and checks that nothing outside the
// store's implementation reads state/ directly.
// Locked once merged: an implementation pull request may not change it (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { graphStoreContract } from "./graph-store.contract.ts";
import { MemoryGraphStore } from "../../src/store/memory.ts";

graphStoreContract("memory store", () => new MemoryGraphStore());

const ROOT = new URL("../../", import.meta.url).pathname;
const STORE_DIR = "src/store/";

function sourceFiles(dir: string): string[] {
  return readdirSync(join(ROOT, dir), { withFileTypes: true, recursive: true })
    .filter((e) => e.isFile() && e.name.endsWith(".ts"))
    .map((e) => relative(ROOT, join(e.parentPath, e.name)));
}

// A path that names the state directory: "state/...", 'state', `state`, or a join("state", ...) argument.
const STATE_PATH = /(["'`])(\.\/)?state(\/[^"'`]*)?\1/;

test("no code outside the store's implementation names the state/ directory", () => {
  const offenders = [...sourceFiles("src"), ...sourceFiles("infra")]
    .filter((f) => !f.startsWith(STORE_DIR))
    .filter((f) => STATE_PATH.test(readFileSync(join(ROOT, f), "utf8")));
  assert.deepEqual(offenders, []);
});

test("the state/ check catches the ways a path is written", () => {
  for (const text of [`readFileSync("state/nodes.jsonl")`, `join('state', "x")`, "`./state/${f}`", `"state"`]) {
    assert.ok(STATE_PATH.test(text), text);
  }
  for (const text of [`const state = 1`, `"statement"`, `"the state of things"`, `"src/statefulness"`]) {
    assert.ok(!STATE_PATH.test(text), text);
  }
});
