// J-123 (ADR-0040; kit SPEC E11): the product owner and the criteria reviewer see the product's locked tests.
// Why: in tictactoe v5 neither could read them, so two conflicts were found only by building: a robot turn of about one
// second against J-4's locked 100-500 ms test (tictactoe #125), and a "random delay" criterion against J-4's scripted
// Math.random, which cost two refused builds (#129, #131) and an owner PRD change (#132).
//   src/planning/locked-tests.ts
//     testNames(source) -> the first argument of each test(...) call, in order
//     lockedTestIndex(files) -> one line per tests/J-n/*.(test|spec).ts, in path order:
//       "<path> (job J-n): <name>; <name>" (or "(no named tests)")
//     PLANNING_TURNS = 4; PLANNING_READ_TOOL (read_files); ANSWER_TOOL (answer, { text })
//     planningAsk({ intentId, prompt, call, planning, marker }) -> the answer's text, or "" when none came. Each turn
//       offers read_files and answer, choice "any", and "answer" on the last. read_files serves only plain paths under
//       tests/ or prd/; others are refused in the call's result. planning.reads and planning.refused keep the paths.
//     githubPlanningContext(fetch, repository, token?) -> the context from the repository's main: the tree is listed
//       once, each locked test file read for its names; read() serves files, cached; the token goes to api.github.com
//   With planning, proposeJobs, reviewCriteria and reviseJobs put the index in their prompt, add their role's planning
//   rules (PRODUCT_OWNER_PLANNING_RULES, REVIEWER_PLANNING_RULES, REVISER_PLANNING_RULES), and answer through
//   planningAsk; without it they make one call as before. Each CLI passes planning from githubPlanningContext with
//   RECORDS_READ_TOKEN and prints what was read.
// No network calls: GitHub and the model are faked. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  ANSWER_TOOL, githubPlanningContext, lockedTestIndex, PLANNING_READ_TOOL, PLANNING_TURNS, planningAsk, testNames, type PlanningContext,
} from "../../src/planning/locked-tests.ts";
import { PRODUCT_OWNER_PLANNING_RULES, proposeJobs } from "../../src/product-owner/product-owner.ts";
import { REVIEWER_PLANNING_RULES, reviewCriteria } from "../../src/reviewer/reviewer.ts";
import { REVISER_PLANNING_RULES } from "../../src/product-owner/revise.ts";
import type { MeteredCall, ModelRequest, ModelResponse, ToolCall } from "../../src/run/run.ts";

const MARKER = "0123456789abcdef0123456789abcdef";
const J4 = "tests/J-4/bot-move.spec.ts";
const J4_SOURCE = [
  "import { test, expect } from '@playwright/test';",
  "test('bot places O after player places X, within 100-500 ms', async ({ page }) => {});",
  'test("bot never places O in an already-occupied cell", async () => {});',
  "test.only(`bot timing: responds between 100 ms and 500 ms`, async () => {});",
  "test.describe('group', () => {});",
].join("\n");

test("testNames reads each test's name, whatever the quotes", () => {
  assert.deepEqual(testNames(J4_SOURCE), [
    "bot places O after player places X, within 100-500 ms",
    "bot never places O in an already-occupied cell",
    "bot timing: responds between 100 ms and 500 ms",
  ]);
});

test("the index has one line per locked test file, with its job and test names, in path order", () => {
  const idx = lockedTestIndex([
    { path: "tests/J-5/result.spec.ts", content: "test('win message', () => {});" },
    { path: J4, content: J4_SOURCE },
    { path: "tests/J-4/helpers.ts", content: "export {}" },
    { path: "src/main.ts", content: "test('no', () => {})" },
    { path: "tests/J-6/empty.test.ts", content: "// nothing yet" },
  ]);
  assert.deepEqual(idx, [
    `${J4} (job J-4): bot places O after player places X, within 100-500 ms; bot never places O in an already-occupied cell; bot timing: responds between 100 ms and 500 ms`,
    "tests/J-5/result.spec.ts (job J-5): win message",
    "tests/J-6/empty.test.ts (job J-6): (no named tests)",
  ]);
});

const FILES: Record<string, string> = { [J4]: J4_SOURCE, "prd/PRD-001-x.md": "# PRD-001", "src/main.ts": "secret code" };
const context = (): PlanningContext => ({ index: lockedTestIndex([{ path: J4, content: J4_SOURCE }]), read: async (p) => FILES[p], reads: [], refused: [] });
const call = (name: string, input: Record<string, unknown>, id: string): ToolCall => ({ id, name, input });

function scripted(replies: ToolCall[][]): MeteredCall & { requests: ModelRequest[] } {
  const requests: ModelRequest[] = [];
  let i = 0;
  const f = (async (r: ModelRequest): Promise<ModelResponse> => { requests.push(structuredClone(r)); return { output: "", calls: replies[i++] ?? [], tokens: 10, costUsd: 0.001 }; }) as MeteredCall & { requests: ModelRequest[] };
  f.requests = requests;
  return f;
}

test("planningAsk serves tests/ and prd/, refuses anything else, and returns the answer's text", async () => {
  const planning = context();
  const c = scripted([
    [call(PLANNING_READ_TOOL.name, { paths: [J4, "src/main.ts", "../x", "prd/PRD-001-x.md"] }, "r1")],
    [call(ANSWER_TOOL.name, { text: '{"ok":1}' }, "a")],
  ]);
  const text = await planningAsk({ intentId: "i", prompt: "p", call: c, planning, marker: MARKER });
  assert.equal(text, '{"ok":1}');
  assert.deepEqual(planning.reads, [J4, "prd/PRD-001-x.md"]);
  assert.deepEqual(planning.refused, ["src/main.ts", "../x"]);
  const result = c.requests[1]!.turns![0]!.results[0]!;
  assert.match(result.text, /bot timing/);
  assert.doesNotMatch(result.text, /secret code/);
  assert.match(result.text, /outside tests\/ and prd\//);
  assert.deepEqual(c.requests[0]!.tools!.map((t) => t.name), [PLANNING_READ_TOOL.name, ANSWER_TOOL.name]);
});

test("the last turn forces the answer, and no answer is an empty one", async () => {
  const reads = Array.from({ length: PLANNING_TURNS }, (_, k) => [call(PLANNING_READ_TOOL.name, { paths: [J4] }, `r${k}`)]);
  const c = scripted(reads);
  const text = await planningAsk({ intentId: "i", prompt: "p", call: c, planning: context(), marker: MARKER });
  assert.equal(text, "");
  assert.equal(c.requests.length, PLANNING_TURNS);
  assert.deepEqual(c.requests.map((r) => r.choice), [...Array(PLANNING_TURNS - 1).fill("any"), ANSWER_TOOL.name]);
});

const PRODUCT = "owner/todo-cli";
const OUTCOME = "# Add todos\n\nPersonas: Owner\nRepository: owner/todo-cli\n\n## Done when\n- A todo can be added.\n";
const GRAPH = "# Graph\n\n## Outcomes\n\n| ID | Outcome | Factory outcome |\n|---|---|---|\n| [PRD-001](prd/PRD-001-list-todos.md) | List todos | outcomes/0001-list.md |\n\n## Jobs\n\n| Job | Title | Requires | Anchors | Status |\n|---|---|---|---|---|\n| J-1 | Read the todo file | | `src/store.ts` | proven |\n";
const PROPOSAL = JSON.stringify({ repository: PRODUCT, prd: { id: "PRD-002", title: "Add todos" }, jobs: [{ id: "J-2", title: "Add a todo", criteria: ["`todo add x` appends x."], requires: ["J-1"], anchors: ["src/add.ts"] }] });

test("with the index the product owner reads the locked tests, then answers; without it, one call as before", async () => {
  const c = scripted([[call(PLANNING_READ_TOOL.name, { paths: [J4] }, "r")], [call(ANSWER_TOOL.name, { text: PROPOSAL }, "a")]]);
  const planning = context();
  const r = await proposeJobs({ intentId: "I", outcome: { file: "outcomes/0002-add.md", text: OUTCOME }, factoryRepository: "owner/factory", granted: [PRODUCT], readGraph: async () => GRAPH, call: c, marker: MARKER, planning });
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepEqual(r.proposal.jobs.map((j) => j.id), ["J-2"]);
  assert.ok(c.requests[0]!.prompt.includes(PRODUCT_OWNER_PLANNING_RULES.split("\n")[0]!), "the planning rules are in the instructions");
  assert.ok(c.requests[0]!.prompt.includes(`${J4} (job J-4)`), "the index is in the prompt");
  assert.deepEqual(planning.reads, [J4]);

  const one = scripted([]);
  const single = (async (rq: ModelRequest) => { one.requests.push(rq); return { output: PROPOSAL, tokens: 1, costUsd: 0 }; }) as MeteredCall;
  const r2 = await proposeJobs({ intentId: "I", outcome: { file: "outcomes/0002-add.md", text: OUTCOME }, factoryRepository: "owner/factory", granted: [PRODUCT], readGraph: async () => GRAPH, call: single, marker: MARKER });
  assert.ok(r2.ok);
  assert.equal(one.requests[0]!.tools, undefined);
  assert.ok(!one.requests[0]!.prompt.includes(PRODUCT_OWNER_PLANNING_RULES.split("\n")[0]!));
});

test("with the index the reviewer is told to challenge a criterion a locked test contradicts", async () => {
  const c = scripted([[call(ANSWER_TOOL.name, { text: JSON.stringify({ challenges: [{ job: "J-28", missing: "The delay conflicts with tests/J-4/bot-move.spec.ts", why: "J-4 allows at most 500 ms" }] }) }, "a")]]);
  const r = await reviewCriteria({ intentId: "review:x", outcome: { file: "outcomes/0002-add.md", text: OUTCOME }, jobs: [{ id: "J-28", title: "Delay", criteria: ["The bot waits 1 s"] }], call: c, marker: MARKER, planning: context() });
  assert.ok(r.ok, JSON.stringify(r));
  assert.equal(r.challenges.length, 1);
  assert.ok(c.requests[0]!.prompt.includes(REVIEWER_PLANNING_RULES.split("\n").at(-2)!));
  assert.match(REVIEWER_PLANNING_RULES, /locked test/);
  assert.match(PRODUCT_OWNER_PLANNING_RULES, /Owner: change locked test/);
  assert.match(REVISER_PLANNING_RULES, /locked tests/);
});

test("githubPlanningContext lists main once, indexes the locked tests, and reads with the token", async () => {
  const urls: string[] = [];
  const auths: (string | undefined)[] = [];
  const fetch = async (url: string, init?: { headers?: Record<string, string> }) => {
    urls.push(url);
    auths.push(init?.headers?.["authorization"]);
    if (url.endsWith("/git/trees/HEAD?recursive=1")) return new Response(JSON.stringify({ tree: [{ path: J4, type: "blob" }, { path: "src/main.ts", type: "blob" }, { path: "tests/J-4", type: "tree" }] }), { status: 200 });
    if (url.endsWith(`/contents/${J4}`)) return new Response(J4_SOURCE, { status: 200 });
    if (url.endsWith("/contents/prd/PRD-001-x.md")) return new Response("# PRD", { status: 200 });
    return new Response("", { status: 404 });
  };
  const p = await githubPlanningContext(fetch, "tjgionet/tictactoe", "tok");
  assert.equal(p.index.length, 1);
  assert.match(p.index[0]!, /^tests\/J-4\/bot-move\.spec\.ts \(job J-4\): bot places O/);
  assert.equal(await p.read(J4), J4_SOURCE, "served from the cache");
  assert.equal(await p.read("prd/PRD-001-x.md"), "# PRD");
  assert.equal(await p.read("prd/none.md"), undefined);
  assert.equal(urls.filter((u) => u.endsWith(`/contents/${J4}`)).length, 1);
  assert.ok(urls.every((u) => u.startsWith("https://api.github.com/repos/tjgionet/tictactoe/")));
  assert.ok(auths.every((a) => a === "Bearer tok"));
});

for (const cli of ["src/product-owner/propose-cli.ts", "src/product-owner/revise-cli.ts", "src/reviewer/review-cli.ts"]) {
  test(`${cli} passes planning from githubPlanningContext with RECORDS_READ_TOKEN, and prints what was read`, () => {
    const text = readFileSync(new URL(`../../${cli}`, import.meta.url), "utf8");
    assert.match(text, /planning: async \(repository: string\) => \(planned = await githubPlanningContext\(globalThis\.fetch as any, repository, process\.env\["RECORDS_READ_TOKEN"\]\)\)/);
    assert.match(text, /Planning: \$\{planned\.index\.length\} locked test file\(s\) indexed/);
  });
}
