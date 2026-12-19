// J-103: the reviewer's run for one outcome whose jobs are in its product's graph (PRD-001; ADR-0022, ADR-0012
// rule 6, ADR-0007).
// Reads the outcome from this repository's outcomes/, finds its PRD through the product's graph.md, reads the jobs and
// their criteria from that PRD in the product repository, and makes the reviewer's one model call through a meter
// that enforces the run's caps. It writes nothing anywhere: it returns the checked challenges, for code to record.
// No network, AWS, Bedrock or GitHub calls: the model and the readers are injected.
// Locked once merged: an implementation pull request may not change it (ADR-0005).
//
// The implementation is src/reviewer/review-run.ts. It exports:
//   REVIEW_RUN_REFUSALS  { badOutcomePath: "bad_outcome_path", noRepository: "no_repository",
//                          factoryRepository: "factory_repository", notProposed: "not_proposed", capReached: "cap_reached" }
//   githubFileReader(fetch) -> readFile(repository, path)   a file on the product's main; undefined if absent
//   reviewForOutcome({ outcomeFile, readOutcome, factoryRepository, readFile, model, caps, now })
//       -> { ok: true, repository, prd, jobs, challenges, usage } | { ok: false, reason, detail, usage }
//       prd is the PRD file's path in the product repository; reason may also be one of REVIEW_REFUSALS.
import { test } from "node:test";
import assert from "node:assert/strict";
import { REVIEW_RUN_REFUSALS, githubFileReader, reviewForOutcome } from "../../src/reviewer/review-run.ts";
import { REVIEW_REFUSALS } from "../../src/reviewer/reviewer.ts";
import type { ModelRequest, RunCaps } from "../../src/run/run.ts";

const FACTORY = "owner/factory";
const PRODUCT = "owner/todo-cli";
const NOW = new Date("2026-12-19T12:00:00Z");
const CAPS: RunCaps = { calls: 1, tokens: 100_000, costUsd: 1, deadline: new Date(NOW.getTime() + 60_000) };
const PRD_PATH = "prd/PRD-001-todos.md";

const OUTCOME = [
  "# Keep a todo list", "", "Personas: Busy parent", `Repository: ${PRODUCT}`, "",
  "## Done when", "- A todo can be added.", "- A todo with no text is refused.", "",
].join("\n");
const GRAPH = [
  "# Graph", "", "## Outcomes", "", "| ID | Outcome | Factory outcome |", "|---|---|---|",
  `| [PRD-001](${PRD_PATH}) | Todos | outcomes/todos.md |`, "",
  "## Jobs", "", "| Job | Title | Requires | Anchors | Status |", "|---|---|---|---|---|",
  "| J-1 | Add a todo | | `src/` | open |", "",
].join("\n");
const PRD = [
  "# PRD-001: Todos", "", "Personas: Busy parent", "", "## Jobs", "",
  "### J-1 Add a todo", "Requires: none. Anchors: `src/`.", "", "- `todo add <text>` stores the todo", "",
].join("\n");

function files(overrides: Record<string, string | undefined> = {}) {
  const all: Record<string, string | undefined> = { [`${PRODUCT}:graph.md`]: GRAPH, [`${PRODUCT}:${PRD_PATH}`]: PRD, ...overrides };
  const reads: string[] = [];
  return { reads, readFile: async (repository: string, path: string) => { reads.push(`${repository}:${path}`); return all[`${repository}:${path}`]; } };
}

function model(output: string) {
  const requests: ModelRequest[] = [];
  return { requests, model: async (r: ModelRequest) => { requests.push(r); return { output, tokens: 1200, costUsd: 0.01 }; } };
}

const CHALLENGE = { job: "J-1", missing: "Adding a todo with no text", why: "The outcome refuses it; no criterion does." };

test("reviews the jobs in the outcome's PRD, in one metered call, and returns the checked challenges", async () => {
  const f = files();
  const m = model(JSON.stringify({ challenges: [CHALLENGE] }));
  const r = await reviewForOutcome({
    outcomeFile: "outcomes/todos.md", readOutcome: () => OUTCOME, factoryRepository: FACTORY, readFile: f.readFile, model: m.model, caps: CAPS, now: () => NOW,
  });
  assert.ok(r.ok, JSON.stringify(r));
  assert.equal(r.repository, PRODUCT);
  assert.equal(r.prd, PRD_PATH);
  assert.deepEqual(r.jobs, [{ id: "J-1", title: "Add a todo", criteria: ["`todo add <text>` stores the todo"] }]);
  assert.deepEqual(r.challenges, [CHALLENGE]);
  assert.deepEqual(r.usage, { calls: 1, tokens: 1200, costUsd: 0.01 });
  assert.equal(m.requests.length, 1);
  assert.ok(m.requests[0]!.prompt.includes("`todo add <text>` stores the todo"));
  assert.deepEqual(f.reads, [`${PRODUCT}:graph.md`, `${PRODUCT}:${PRD_PATH}`]);
});

test("refusals come before any model call, each with its reason", async () => {
  const cases: [string, Partial<Parameters<typeof reviewForOutcome>[0]>, string][] = [
    ["bad path", { outcomeFile: "../secrets.md" }, REVIEW_RUN_REFUSALS.badOutcomePath],
    ["no repository", { readOutcome: () => OUTCOME.replace(`Repository: ${PRODUCT}\n`, "") }, REVIEW_RUN_REFUSALS.noRepository],
    ["the factory", { readOutcome: () => OUTCOME.replace(PRODUCT, FACTORY) }, REVIEW_RUN_REFUSALS.factoryRepository],
    ["no graph", { readFile: files({ [`${PRODUCT}:graph.md`]: undefined }).readFile }, REVIEW_RUN_REFUSALS.notProposed],
    ["not in the graph", { outcomeFile: "outcomes/other.md" }, REVIEW_RUN_REFUSALS.notProposed],
    ["no PRD file", { readFile: files({ [`${PRODUCT}:${PRD_PATH}`]: undefined }).readFile }, REVIEW_RUN_REFUSALS.notProposed],
    ["a PRD link outside prd/", { readFile: files({ [`${PRODUCT}:graph.md`]: GRAPH.replace(PRD_PATH, "../x/PRD-001.md") }).readFile }, REVIEW_RUN_REFUSALS.notProposed],
    ["no jobs in the PRD", { readFile: files({ [`${PRODUCT}:${PRD_PATH}`]: "# PRD-001: Todos\n" }).readFile }, REVIEW_REFUSALS.noJobs],
    ["no calls left", { caps: { ...CAPS, calls: 0 } }, REVIEW_RUN_REFUSALS.capReached],
  ];
  for (const [what, o, reason] of cases) {
    const m = model(JSON.stringify({ challenges: [] }));
    const r = await reviewForOutcome({
      outcomeFile: "outcomes/todos.md", readOutcome: () => OUTCOME, factoryRepository: FACTORY, readFile: files().readFile, model: m.model, caps: CAPS, now: () => NOW,
      ...o,
    });
    assert.equal(r.ok, false, what);
    if (!r.ok) {
      assert.equal(r.reason, reason, what);
      assert.ok(r.detail.length > 0, what);
      assert.equal(r.usage.calls, 0, what);
    }
    assert.equal(m.requests.length, 0, what);
  }
});

test("a PRD link in the product's graph that is not a file in prd/ is never read", async () => {
  for (const link of ["../x/PRD-001.md", "prd/../secrets.md", "src/PRD-001.md", "prd/sub/PRD-001.md", "https://example.com/prd/PRD-001.md"]) {
    const reads: string[] = [];
    const readFile = async (repository: string, path: string) => {
      reads.push(path);
      return path === "graph.md" ? GRAPH.replace(PRD_PATH, link) : PRD;
    };
    const m = model(JSON.stringify({ challenges: [] }));
    const r = await reviewForOutcome({
      outcomeFile: "outcomes/todos.md", readOutcome: () => OUTCOME, factoryRepository: FACTORY, readFile, model: m.model, caps: CAPS, now: () => NOW,
    });
    assert.equal(r.ok, false, link);
    if (!r.ok) assert.equal(r.reason, REVIEW_RUN_REFUSALS.notProposed, link);
    assert.deepEqual(reads, ["graph.md"], link);
    assert.equal(m.requests.length, 0, link);
  }
});

test("an unreadable review is refused, with the call counted", async () => {
  const m = model("Looks good to me!");
  const r = await reviewForOutcome({
    outcomeFile: "outcomes/todos.md", readOutcome: () => OUTCOME, factoryRepository: FACTORY, readFile: files().readFile, model: m.model, caps: CAPS, now: () => NOW,
  });
  assert.equal(r.ok, false);
  if (!r.ok) {
    assert.equal(r.reason, REVIEW_REFUSALS.badReview);
    assert.equal(r.usage.calls, 1);
  }
});

test("the file reader reads raw content from the product's main, and treats 404 as absent", async () => {
  const urls: string[] = [];
  const read = githubFileReader(async (url: string, init?: { headers?: Record<string, string> }) => {
    urls.push(url);
    assert.equal(init?.headers?.["accept"], "application/vnd.github.raw+json");
    return url.endsWith("/missing.md?ref=main") ? new Response("", { status: 404 }) : new Response("text", { status: 200 });
  });
  assert.equal(await read(PRODUCT, PRD_PATH), "text");
  assert.equal(await read(PRODUCT, "prd/missing.md"), undefined);
  assert.deepEqual(urls, [
    `https://api.github.com/repos/${PRODUCT}/contents/${PRD_PATH}?ref=main`,
    `https://api.github.com/repos/${PRODUCT}/contents/prd/missing.md?ref=main`,
  ]);
  const failing = githubFileReader(async () => new Response("", { status: 500 }));
  await assert.rejects(failing(PRODUCT, "graph.md"));
});
