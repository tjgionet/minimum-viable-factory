// J-402: Facts reach later work, and stale ones do not (PRD-004, kit E4, E11).
// The brief for a new intent includes the facts on its anchors (J-104). A fact whose anchor changed after the commit
// it was observed at is stale, decided by code from git, and is left out until it is confirmed (a new fact observed
// at a later commit supersedes it) or superseded.
// Locked once merged: an implementation pull request may not change it (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MemoryGraphStore } from "../../src/store/memory.ts";
import { buildBrief, dispatchNext, gitChangedSince } from "../../src/coordinator/coordinator.ts";

const NOW = new Date("2026-06-01T12:00:00Z");

function repo() {
  const cwd = mkdtempSync(join(tmpdir(), "j402-"));
  const git = (...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", ...a], { cwd, encoding: "utf8" }).trim();
  git("init", "-q");
  mkdirSync(join(cwd, "src"));
  for (const f of ["same.ts", "changed.ts", "deleted.ts"]) writeFileSync(join(cwd, "src", f), `${f} v1\n`);
  git("add", "-A");
  git("commit", "-q", "-m", "observed");
  const observed = git("rev-parse", "HEAD");
  writeFileSync(join(cwd, "src", "changed.ts"), "changed.ts v2\n");
  rmSync(join(cwd, "src", "deleted.ts"));
  git("add", "-A");
  git("commit", "-q", "-m", "later");
  return { cwd, observed, head: git("rev-parse", "HEAD") };
}

async function setup() {
  const r = repo();
  const s = new MemoryGraphStore();
  await s.addNode({ id: "J-1", graph: "prd", kind: "job", title: "Report" });
  for (const a of ["src/same.ts", "src/changed.ts", "src/deleted.ts"]) await s.addAnchor("J-1", a);
  const fact = async (id: string, anchors: string[], commit: string) => {
    await s.addNode({ id, graph: "exploration", kind: "fact", title: id, payload: { statement: `${id}.`, commit } });
    for (const a of anchors) await s.addAnchor(id, a);
  };
  const brief = async () => {
    const d = await dispatchNext(s, ["integration"], NOW);
    return (await buildBrief(s, d!.intentId, { changedSince: gitChangedSince(r.cwd), capChars: 100_000 })).facts.map((f) => f.id).sort();
  };
  return { s, r, fact, brief };
}

// The PRD-004 test for J-402.
test("a fact on a file changed since is withheld; a fact on an unchanged file is included", async () => {
  const { r, fact, brief } = await setup();
  await fact("F-same", ["src/same.ts"], r.observed);
  await fact("F-changed", ["src/changed.ts"], r.observed);
  assert.deepEqual(await brief(), ["F-same"]);
});

test("a fact on a file deleted since is stale", async () => {
  const { r, fact, brief } = await setup();
  await fact("F-deleted", ["src/deleted.ts"], r.observed);
  assert.deepEqual(await brief(), []);
});

test("a fact anchored to several files is stale if any of them changed", async () => {
  const { r, fact, brief } = await setup();
  await fact("F-both", ["src/same.ts", "src/changed.ts"], r.observed);
  assert.deepEqual(await brief(), []);
});

test("a stale fact confirmed at a later commit reaches the brief again, through the fact that supersedes it", async () => {
  const { s, r, fact, brief } = await setup();
  await fact("F-old", ["src/changed.ts"], r.observed);
  assert.deepEqual(await brief(), []);
  await fact("F-confirmed", ["src/changed.ts"], r.head);
  await s.addEdge({ src: "F-confirmed", dst: "F-old", kind: "supersedes" });
  await s.setStatus("F-old", "superseded");
  assert.deepEqual(await brief(), ["F-confirmed"]);
});

test("a fact stamped with a commit git does not know is stale, and one with no commit never reaches the brief", async () => {
  const { s, fact, brief } = await setup();
  await fact("F-unknown", ["src/same.ts"], "f".repeat(40));
  await s.addNode({ id: "F-unstamped", graph: "exploration", kind: "fact", title: "x", payload: { statement: "x" } });
  await s.addAnchor("F-unstamped", "src/same.ts");
  assert.deepEqual(await brief(), []);
});
