// J-101: Outcomes are files the owner commits (PRD-001, ADR-0002).
// An outcome is a Markdown file in outcomes/ with a title, the personas it serves, and what done looks like. The
// factory reads outcomes only from outcomes/ on main, through git: a file only in the working copy, on another
// branch, or in an issue, comment, or pull request is never read.
// Locked once merged: an implementation pull request may not change it (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { MemoryGraphStore } from "../../src/store/memory.ts";
import { ingestOutcomes, readOutcomes } from "../../src/outcomes/outcomes.ts";

const OUTCOME = [
  "# Convert durations on the command line",
  "",
  "Personas: P1 Owner",
  "",
  "## Done when",
  "",
  "- `dur 1h30m` prints 5400.",
  "- An unreadable duration exits 2 with a message.",
  "",
].join("\n");

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", ["-c", "user.name=owner", "-c", "user.email=owner@example.invalid", ...args], { cwd, encoding: "utf8" });
}

function repo(): string {
  const cwd = mkdtempSync(join(tmpdir(), "j101-"));
  git(cwd, "init", "-q", "-b", "main");
  writeFileSync(join(cwd, "README.md"), "# product\n");
  git(cwd, "add", "-A");
  git(cwd, "commit", "-q", "-m", "base");
  return cwd;
}

function commit(cwd: string, files: Record<string, string>, message = "outcome"): void {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(cwd, path, ".."), { recursive: true });
    writeFileSync(join(cwd, path), text);
  }
  git(cwd, "add", "--", ...Object.keys(files));
  git(cwd, "commit", "-q", "-m", message);
}

// The PRD-001 test for J-101, read the only way the factory reads: from git, on main.
test("an outcome committed to outcomes/ on main creates an outcome node; the same text elsewhere creates nothing", async () => {
  const cwd = repo();
  const s = new MemoryGraphStore();

  // The same text written as an issue, a pull request body, or a comment reaches the factory only as data it never
  // reads. In a working copy it is an uncommitted file, or a file on a branch other than main.
  writeFileSync(join(cwd, "issue-body.md"), OUTCOME);
  mkdirSync(join(cwd, "outcomes"));
  writeFileSync(join(cwd, "outcomes", "0001-durations.md"), OUTCOME);
  assert.deepEqual(await ingestOutcomes(s, cwd), [], "an uncommitted outcome is not read");

  git(cwd, "switch", "-q", "-c", "proposal");
  commit(cwd, { "outcomes/0001-durations.md": OUTCOME }, "proposed outcome");
  git(cwd, "switch", "-q", "main");
  assert.deepEqual(await ingestOutcomes(s, cwd), [], "an outcome on another branch is not read");
  assert.deepEqual(await s.listNodes({ kind: "outcome" }), []);

  commit(cwd, { "outcomes/0001-durations.md": OUTCOME });
  assert.deepEqual(await ingestOutcomes(s, cwd), ["outcome-0001-durations"]);
  const node = await s.getNode("outcome-0001-durations");
  assert.equal(node?.graph, "prd");
  assert.equal(node?.kind, "outcome");
  assert.equal(node?.title, "Convert durations on the command line");
  assert.deepEqual(node?.payload?.["personas"], ["P1 Owner"]);
  assert.deepEqual(node?.payload?.["doneWhen"], ["`dur 1h30m` prints 5400.", "An unreadable duration exits 2 with a message."]);
  assert.equal(node?.payload?.["file"], "outcomes/0001-durations.md");
  assert.match(String(node?.payload?.["commit"]), /^[0-9a-f]{40}$/);
});

test("outcomes are read from main even when another branch is checked out", async () => {
  const cwd = repo();
  commit(cwd, { "outcomes/0001-durations.md": OUTCOME });
  git(cwd, "switch", "-q", "-c", "elsewhere");
  commit(cwd, { "outcomes/0001-durations.md": OUTCOME.replace("Convert durations", "Something else entirely") }, "edited on a branch");
  const outcomes = readOutcomes(cwd);
  assert.deepEqual(outcomes.map((o) => o.title), ["Convert durations on the command line"]);
});

test("ingesting twice adds each outcome once", async () => {
  const cwd = repo();
  commit(cwd, { "outcomes/0001-durations.md": OUTCOME, "outcomes/0002-second.md": OUTCOME.replace("Convert durations", "Second") });
  const s = new MemoryGraphStore();
  assert.deepEqual((await ingestOutcomes(s, cwd)).sort(), ["outcome-0001-durations", "outcome-0002-second"]);
  assert.deepEqual(await ingestOutcomes(s, cwd), []);
  assert.equal((await s.listNodes({ kind: "outcome" })).length, 2);
});

test("only Markdown files directly in outcomes/ are outcomes", async () => {
  const cwd = repo();
  commit(cwd, {
    "outcomes/0001-durations.md": OUTCOME,
    "outcomes/notes.txt": "not an outcome",
    "outcomes/drafts/0002-draft.md": OUTCOME,
    "docs/0003-elsewhere.md": OUTCOME,
  });
  assert.deepEqual(readOutcomes(cwd).map((o) => o.file), ["outcomes/0001-durations.md"]);
});

test("an outcome without a title, personas, or done criteria is refused, naming the file", () => {
  const broken: [string, string][] = [
    ["no title", OUTCOME.replace(/^# .*\n/, "")],
    ["no personas", OUTCOME.replace(/^Personas: .*\n/m, "")],
    ["empty personas", OUTCOME.replace(/^Personas: .*$/m, "Personas:")],
    ["no done section", OUTCOME.replace(/## Done when[\s\S]*/, "")],
    ["an empty done section", OUTCOME.replace(/## Done when[\s\S]*/, "## Done when\n\n")],
  ];
  for (const [why, text] of broken) {
    const cwd = repo();
    commit(cwd, { "outcomes/0001-durations.md": text });
    assert.throws(() => readOutcomes(cwd), /outcomes\/0001-durations\.md/, why);
  }
});

test("a repository with no outcomes/ on main has no outcomes", () => {
  assert.deepEqual(readOutcomes(repo()), []);
});

const ROOT = new URL("../../", import.meta.url).pathname;

// Two exceptions, by name, both the gate's. Its outcome merge (J-703) lists pull requests so it can merge approved
// outcomes, and its product writer (J-102) checks the pull request it opened in a product repository before merging
// it. Each reads pull request metadata, never a description or title; tests/J-703/gate-merge.test.ts and
// tests/J-102/product-writer.test.ts prove that by handing them pull requests whose description and title throw when read.
const READS_PULL_METADATA_ONLY = new Set(["src/gate/outcome-merge.ts", "src/gate/product-writer.ts"]);

test("no factory code reads GitHub issues, comments, or pull request bodies", () => {
  const offenders: string[] = [];
  for (const e of readdirSync(join(ROOT, "src"), { withFileTypes: true, recursive: true })) {
    if (!e.isFile() || !e.name.endsWith(".ts")) continue;
    const f = relative(ROOT, join(e.parentPath, e.name));
    if (READS_PULL_METADATA_ONLY.has(f)) continue;
    readFileSync(join(ROOT, f), "utf8").split("\n").forEach((line, i) => {
      const readsGitHubText =
        /["'`][^"'`]*\/(issues|comments|pulls)\b[^"'`]*["'`]/.test(line) && !/method:\s*["'`](POST|PATCH)["'`]/.test(line) ||
        /["'`](issue|pr)["'`]\s*,\s*["'`](view|list)["'`]/.test(line) ||
        /github\.event\.(issue|comment|pull_request)\.(body|title)/.test(line);
      if (readsGitHubText) offenders.push(`${f}:${i + 1}`);
    });
  }
  assert.deepEqual(offenders, []);
});
