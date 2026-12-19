// J-705: the page shows the factory's status from its records (PRD-007, ADR-0021, ADR-0022).
// The status is computed from a product repository's state/ records and the Actions API's runs: job states by the
// proof query (J-201), the frontier by the coordinator's own rule (J-104), open escalations (J-503), and cost so far
// from the runs' recorded usage (J-501, J-502). Nothing on it is the agent's own account of progress: a job's status
// field and a worker's reported success are never read. No network: the records come from a fixture source.
// Locked once merged: an implementation pull request may not change it (ADR-0005).
//
// The implementation is src/console/status.ts. It exports:
//   interface StatusSource { stateFile(name) -> Promise<string | undefined>; actionsRuns() -> Promise<ActionsRun[]> }
//     stateFile reads one state/ file (JSON Lines, as the file store writes them) by its name, undefined if absent.
//   interface ActionsRun { id, name, status, conclusion: string | null, url, createdAt, headSha? }
//   statusFromRecords(source, { repository, requiredChecks, now }) -> Promise<FactoryStatus>, JSON-ready:
//     { repository, computedAt (ISO), requiredChecks,
//       jobs: [{ id, title, proven, frontier, evidence: [{ test, checkType, passed, runAt (ISO), commit?, runLink? }] }]
//             sorted by id; evidence is each proving test's latest run of each check type,
//       frontier: job ids in the coordinator's order,
//       escalations: the open ones, newest first: [{ id, trigger, jobId?, summary, evidence, decision, openedAt }],
//       cost: { usd, calls, tokens, runs } summed over every recorded run,
//       actions: ActionsRun[] }
//     A state record it cannot read rejects: the store never guesses.
//   renderStatus(status) -> string: an HTML <section id="status">. Every value is escaped. Each job is one element
//     carrying data-job="<id>" data-state="proven" | "unproven"; each frontier job data-frontier="<id>"; each open
//     escalation data-escalation="<id>"; the cost data-cost-usd="<usd>". Only https://github.com/ URLs become links.
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, appendFileSync } from "node:fs";
import { join } from "node:path";
import { statusFromRecords, renderStatus } from "../../src/console/status.ts";
import { FileGraphStore } from "../../src/store/file.ts";
import { provenJobIds } from "../../src/proof/proven.ts";
import { frontierJobs } from "../../src/coordinator/coordinator.ts";
import { fixtureState, dirSource, T0, REPO, REQ, ACTIONS_RUNS, HOSTILE_TITLE, HOSTILE_SUMMARY, BAD_LINK, RUN_LINK_1 } from "./fixture.ts";

const opts = (requiredChecks: readonly any[] = REQ) => ({ repository: REPO, requiredChecks, now: T0 });

// The PRD-007 test for J-705: for a fixture state branch, the page's job states match the proof query's results.
test("for the fixture state, each job's state is the proof query's answer, and the page shows the same states", async () => {
  const dir = await fixtureState();
  for (const req of [REQ, ["unit", "type_check"]] as const) {
    const store = await FileGraphStore.open(dir);
    const proven = new Set(await provenJobIds(store, req, T0));
    const s = await statusFromRecords(dirSource(dir).source, opts(req));
    const jobs = (await store.listNodes({ graph: "prd", kind: "job" })).map((j) => j.id).sort();
    assert.deepEqual(s.jobs.map((j) => j.id), jobs, "every job, sorted by id");
    for (const j of s.jobs) assert.equal(j.proven, proven.has(j.id), `${j.id} under ${req.join(",")}`);

    const html = renderStatus(s);
    const shown = new Map([...html.matchAll(/data-job="([^"]+)"[^>]*data-state="(proven|unproven)"/g)].map((m) => [m[1]!, m[2]!]));
    assert.deepEqual([...shown.keys()].sort(), jobs, "the page shows every job once");
    for (const id of jobs) assert.equal(shown.get(id), proven.has(id) ? "proven" : "unproven", `page state of ${id}`);
  }
});

test("known answer: under unit, only J-1 is proven", async () => {
  const s = await statusFromRecords(dirSource(await fixtureState()).source, opts());
  assert.deepEqual(s.jobs.filter((j) => j.proven).map((j) => j.id), ["J-1"]);
});

test("a job's status field and its worker's reported success are not evidence", async () => {
  const s = await statusFromRecords(dirSource(await fixtureState()).source, opts());
  const j4 = s.jobs.find((j) => j.id === "J-4")!;
  assert.equal(j4.proven, false, "J-4's status field says proven; its latest run failed");
  assert.doesNotMatch(JSON.stringify(s), /reportedSuccess/);
});

test("the frontier is the coordinator's frontier, in its order", async () => {
  const dir = await fixtureState();
  const s = await statusFromRecords(dirSource(dir).source, opts());
  assert.deepEqual(s.frontier, await frontierJobs(await FileGraphStore.open(dir), REQ, T0));
  assert.deepEqual(s.frontier, ["J-4", "J-6", "J-2"]);
  for (const j of s.jobs) assert.equal(j.frontier, s.frontier.includes(j.id), j.id);
  const html = renderStatus(s);
  assert.deepEqual([...html.matchAll(/data-frontier="([^"]+)"/g)].map((m) => m[1]), ["J-4", "J-6", "J-2"]);
});

test("each job's evidence is its proving tests' latest run of each check, with the commit and the run link", async () => {
  const s = await statusFromRecords(dirSource(await fixtureState()).source, opts());
  const ev = (id: string) => s.jobs.find((j) => j.id === id)!.evidence;
  assert.deepEqual(ev("J-1"), [{ test: "T-1", checkType: "unit", passed: true, runAt: "2026-12-18T10:00:00.000Z", commit: "abc1230", runLink: RUN_LINK_1 }]);
  assert.deepEqual(ev("J-4").map((e) => [e.test, e.passed, e.commit]), [["T-4", false, "bad0001"]]);
  assert.deepEqual(ev("J-2"), []);
  const html = renderStatus(s);
  assert.ok(html.includes(`href="${RUN_LINK_1}"`), "a GitHub run link is a link");
  assert.ok(html.includes("abc1230"), "the commit is shown");
});

test("open escalations are listed newest first, and resolved ones are not", async () => {
  const s = await statusFromRecords(dirSource(await fixtureState()).source, opts());
  assert.deepEqual(s.escalations.map((e) => e.id), ["E-3", "E-1"]);
  const e1 = s.escalations[1]!;
  assert.equal(e1.trigger, "repeated-failure");
  assert.equal(e1.jobId, "J-4");
  assert.equal(e1.summary, HOSTILE_SUMMARY);
  assert.deepEqual(e1.evidence, ["https://github.com/acme/widget/actions/runs/104"]);
  assert.equal(e1.decision, "Split J-4 or drop it?");
  assert.equal(e1.openedAt, "2026-12-18T07:00:00.000Z");
  const html = renderStatus(s);
  assert.deepEqual([...html.matchAll(/data-escalation="([^"]+)"/g)].map((m) => m[1]), ["E-3", "E-1"]);
  assert.ok(html.includes("Split J-4 or drop it?"));
});

test("cost so far is the recorded runs' usage, summed", async () => {
  const s = await statusFromRecords(dirSource(await fixtureState()).source, opts());
  assert.deepEqual(s.cost, { usd: 1.75, calls: 10, tokens: 3500, runs: 2 });
  assert.match(renderStatus(s), /data-cost-usd="1\.75"/);
});

test("the Actions API's runs are passed through, and the status names its repository, checks and time", async () => {
  const s = await statusFromRecords(dirSource(await fixtureState()).source, opts());
  assert.deepEqual(s.actions, ACTIONS_RUNS);
  assert.equal(s.repository, REPO);
  assert.deepEqual(s.requiredChecks, ["unit"]);
  assert.equal(s.computedAt, T0.toISOString());
  assert.deepEqual(JSON.parse(JSON.stringify(s)), s, "JSON-ready");
});

test("an empty state shows no jobs, an empty frontier, no escalations and no cost", async () => {
  const s = await statusFromRecords({ stateFile: async () => undefined, actionsRuns: async () => [] }, opts());
  assert.deepEqual([s.jobs, s.frontier, s.escalations, s.actions], [[], [], [], []]);
  assert.deepEqual(s.cost, { usd: 0, calls: 0, tokens: 0, runs: 0 });
  assert.match(renderStatus(s), /<section id="status"/);
});

test("a state record that cannot be read rejects, rather than showing a guess", async () => {
  const dir = await fixtureState();
  appendFileSync(join(dir, "evidence.jsonl"), "{not json\n");
  await assert.rejects(statusFromRecords(dirSource(dir).source, opts()), /evidence\.jsonl:\d+/);
  writeFileSync(join(dir, "edges.jsonl"), JSON.stringify({ op: "edge", edge: { src: "J-9", dst: "J-1", kind: "requires" } }) + "\n");
  await assert.rejects(statusFromRecords(dirSource(dir).source, opts()), /edges\.jsonl:1/);
});

test("every value on the page is escaped, and only GitHub URLs become links", async () => {
  const s = await statusFromRecords(dirSource(await fixtureState()).source, opts());
  const html = renderStatus(s);
  assert.doesNotMatch(html, /<img|<script|<b>/i, "no markup from the records");
  assert.ok(html.includes("&#60;img src=x onerror=alert(1)&#62; &#38; &#34;quotes&#34;"), "the hostile title is shown, escaped");
  assert.ok(html.includes("&#60;script&#62;alert(2)&#60;/script&#62;"), "the hostile summary is shown, escaped");
  assert.doesNotMatch(html, /href="(?!https:\/\/github\.com\/)/, "every link goes to GitHub");
  assert.ok(html.includes(BAD_LINK), "a link that is not GitHub's is shown as text");
  assert.ok(!html.includes(HOSTILE_TITLE));
  for (const tag of html.match(/<[^>]*>/g) ?? []) {
    assert.doesNotMatch(tag, /\sstyle=|\son[a-z]+=/i, `no inline styles or handlers: the page's CSP stays as it is (${tag})`);
  }
});

test("statusFromRecords reads state only through the source", async () => {
  const dir = await fixtureState();
  const d = dirSource(dir);
  await statusFromRecords(d.source, opts());
  assert.ok(d.reads.includes("nodes.jsonl") && d.reads.includes("evidence.jsonl") && d.reads.includes("actions"));
});
