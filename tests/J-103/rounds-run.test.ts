// ADR-0025 (PRD-001 J-103): the reviewer's run and the product owner's revision run read the product's records and
// its tests on main, and leave alone every job src/reviewer/rounds.ts holds:
//   - the reviewer does not read a job with tests on main, with evidence, or whose rounds are used; if no job is left
//     it makes no model call and refuses with nothing_to_review. Either way it returns the jobs it skipped, with the
//     reason, and the challenges waiting for the owner, with their IDs;
//   - the revision does not revise a held job; if every challenged job is held and one waits for the owner, it makes
//     no model call and refuses with waiting_for_owner, listing the waiting challenges;
//   - once the owner sends a job back, both may work on that job again, and only on it.
// On tjgionet/tictactoe as the factory left it after five recorded reviews (tests/J-103/tictactoe-now.ts), and after
// its first review (tests/J-103/tictactoe.ts). No network, AWS, Bedrock or GitHub calls: the model and the readers are
// injected. Locked once merged: an implementation pull request may not change it (ADR-0005).
//
// The implementation:
//   src/reviewer/review-run.ts  reviewForOutcome({ ..., readRecords?(repository), hasTests?(repository, job) })
//       -> { ok: true, ..., skipped: { job, reason }[], waiting: { id, job, missing }[] } | { ok: false, reason, detail, skipped, waiting, usage }
//     REVIEW_RUN_REFUSALS also has nothingToReview: "nothing_to_review", badProductGraph: "bad_product_graph"
//     githubTestsReader(fetch) -> hasTests(repository, job): a non-empty tests/<job>/ on main, read with no credential
//   src/product-owner/revise-run.ts  reviseForOutcome({ ..., hasTests?(repository, job) })
//       -> { ok: true, patch, skipped, waiting, usage } | { ok: false, reason, detail, skipped, waiting, usage }
//     REVISE_RUN_REFUSALS also has waitingForOwner: "waiting_for_owner"
import { test } from "node:test";
import assert from "node:assert/strict";
import { githubTestsReader, reviewForOutcome, REVIEW_RUN_REFUSALS } from "../../src/reviewer/review-run.ts";
import { reviseForOutcome, REVISE_RUN_REFUSALS } from "../../src/product-owner/revise-run.ts";
import { REVISE_REFUSALS } from "../../src/product-owner/revise.ts";
import { HOLDS, sendBack } from "../../src/reviewer/rounds.ts";
import { prdJobs } from "../../src/reviewer/reviewer.ts";
import { parseProductJobs, productStore } from "../../src/build-job/product-jobs.ts";
import { RecordingStore } from "../../src/store/github-records.ts";
import type { ModelRequest, RunCaps } from "../../src/run/run.ts";
import { CHALLENGES, FACTORY, GRAPH, OUTCOME, OUTCOME_FILE, PRD, PRD_PATH, PRODUCT, RECORDS } from "./tictactoe.ts";
import { OPEN_NOW, PRD_NOW, RECORDS_NOW } from "./tictactoe-now.ts";

const NOW = new Date("2026-12-19T18:00:00Z");
const CAPS: RunCaps = { calls: 1, tokens: 100_000, costUsd: 1, deadline: new Date(NOW.getTime() + 60_000) };
const ALL_WAITING = Object.values(OPEN_NOW).flat().sort();

function world(o: { prd?: string; records?: Record<string, string>; tested?: string[]; output?: string } = {}) {
  const prd = o.prd ?? PRD_NOW;
  const records = o.records ?? RECORDS_NOW;
  const tested = new Set(o.tested ?? ["J-1"]);
  const requests: ModelRequest[] = [];
  const testReads: string[] = [];
  const common = {
    outcomeFile: OUTCOME_FILE, readOutcome: () => OUTCOME, factoryRepository: FACTORY,
    readFile: async (repository: string, path: string) => (repository === PRODUCT ? { "graph.md": GRAPH, [PRD_PATH]: prd }[path] : undefined),
    readRecords: async (repository: string) => { assert.equal(repository, PRODUCT); return (f: string) => records[`state/${f}`]; },
    hasTests: async (repository: string, job: string) => { assert.equal(repository, PRODUCT); testReads.push(job); return tested.has(job); },
    model: async (r: ModelRequest) => { requests.push(r); return { output: o.output ?? JSON.stringify({ challenges: [] }), tokens: 1000, costUsd: 0.01 }; },
    caps: CAPS, now: () => NOW,
  };
  return { common, requests, testReads };
}

/** The records with one more record of the owner sending a job back, written through the store's own rules. */
async function sentBack(records: Record<string, string>, prd: string, job: string): Promise<Record<string, string>> {
  const jobs = parseProductJobs(GRAPH, (p) => (p === PRD_PATH ? prd : undefined));
  const store = new RecordingStore(await productStore(jobs, (f) => records[`state/${f}`]));
  const r = await sendBack(store, job, { by: "tjgionet", reason: "One more round for this one", at: NOW }, { owner: "tjgionet", tested: new Set(["J-1"]) });
  assert.ok(r.ok, JSON.stringify(r));
  assert.equal(store.records.length, 1);
  const out = { ...records };
  out["state/nodes.jsonl"] = out["state/nodes.jsonl"] + JSON.stringify(store.records[0]) + "\n";
  return out;
}

test("tictactoe now: the reviewer has nothing to review, makes no model call, and lists every challenge waiting for the owner", async () => {
  const w = world();
  const r = await reviewForOutcome(w.common);
  assert.equal(r.ok, false);
  assert.equal(!r.ok && r.reason, REVIEW_RUN_REFUSALS.nothingToReview);
  assert.equal(REVIEW_RUN_REFUSALS.nothingToReview, "nothing_to_review");
  assert.equal(w.requests.length, 0);
  assert.equal(r.usage.calls, 0);
  assert.deepEqual(r.skipped, [
    { job: "J-1", reason: HOLDS.tested }, { job: "J-2", reason: HOLDS.waitingForOwner }, { job: "J-3", reason: HOLDS.waitingForOwner },
    { job: "J-4", reason: HOLDS.waitingForOwner }, { job: "J-5", reason: HOLDS.waitingForOwner }, { job: "J-6", reason: HOLDS.waitingForOwner },
  ]);
  assert.deepEqual(r.waiting.map((c) => c.id).sort(), ALL_WAITING);
  assert.ok(r.waiting.every((c) => c.missing.length > 0 && (OPEN_NOW[c.job as keyof typeof OPEN_NOW] as readonly string[]).includes(c.id)));
});

test("after one recorded review, the reviewer reads every untested job and skips the one with tests on main", async () => {
  const w = world({ prd: PRD, records: RECORDS, output: JSON.stringify({ challenges: [{ job: "J-3", missing: "m", why: "w" }] }) });
  const r = await reviewForOutcome(w.common);
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepEqual(r.jobs.map((j) => j.id), ["J-2", "J-3", "J-4", "J-5", "J-6"]);
  assert.deepEqual(r.skipped, [{ job: "J-1", reason: HOLDS.tested }]);
  assert.deepEqual(r.waiting, []);
  assert.equal(w.requests.length, 1);
  const prompt = w.requests[0]!.prompt;
  assert.ok(!prompt.includes("A developer can clone the repo"), "J-1's criteria are not sent to the model");
  assert.ok(prompt.includes("Nine cells are displayed in a 3×3 grid"));
  assert.deepEqual(w.testReads.sort(), ["J-1", "J-2", "J-3", "J-4", "J-5", "J-6"]);

  // A challenge on the job it skipped is refused by the reviewer's own check: J-1 was not reviewed.
  const stray = world({ prd: PRD, records: RECORDS, output: JSON.stringify({ challenges: [{ job: "J-1", missing: "m", why: "w" }] }) });
  const s = await reviewForOutcome(stray.common);
  assert.equal(s.ok, false);
  assert.equal(!s.ok && s.reason, "unknown_job");
});

test("a job with evidence is skipped even when its tests are not seen on main", async () => {
  const w = world({ prd: PRD, records: RECORDS, tested: [] });
  const r = await reviewForOutcome(w.common);
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepEqual(r.skipped, [{ job: "J-1", reason: HOLDS.hasEvidence }]);
  assert.ok(!r.jobs.some((j) => j.id === "J-1"));
});

test("tictactoe now: the revision is waiting for the owner, makes no model call, and lists the waiting challenges", async () => {
  const w = world({ output: JSON.stringify({ jobs: [{ id: "J-2", criteria: ["x"] }] }) });
  const r = await reviseForOutcome(w.common);
  assert.equal(r.ok, false);
  assert.equal(!r.ok && r.reason, REVISE_RUN_REFUSALS.waitingForOwner);
  assert.equal(REVISE_RUN_REFUSALS.waitingForOwner, "waiting_for_owner");
  assert.equal(w.requests.length, 0);
  assert.equal(r.usage.calls, 0);
  assert.deepEqual(r.waiting.map((c) => c.id).sort(), ALL_WAITING);
  assert.deepEqual(r.skipped.map((s) => s.job).sort(), ["J-2", "J-3", "J-4", "J-5", "J-6"]);
  assert.ok(r.skipped.every((s) => s.reason === HOLDS.waitingForOwner));
});

test("after one recorded review the revision still works as before, and never on a tested job", async () => {
  // J-2 has an open challenge but its tests are on main: it is skipped, and the model may not revise it.
  const w = world({ prd: PRD, records: RECORDS, tested: ["J-1", "J-2"], output: JSON.stringify({ jobs: [{ id: "J-2", criteria: ["x"] }] }) });
  const r = await reviseForOutcome(w.common);
  assert.equal(r.ok, false);
  assert.equal(!r.ok && r.reason, REVISE_REFUSALS.notChallenged);
  assert.equal(w.requests.length, 1);
  assert.ok(!w.requests[0]!.prompt.includes(CHALLENGES["J-2"][0]) && !w.requests[0]!.prompt.includes("visually distinguishable at a glance"), "J-2's challenge is not sent");
  assert.deepEqual(r.skipped, [{ job: "J-2", reason: HOLDS.tested }]);
  assert.deepEqual(r.waiting, []);

  const ok = world({ prd: PRD, records: RECORDS, output: JSON.stringify({ jobs: [{ id: "J-3", criteria: ["Tapping an empty cell marks it with X", "No tap does anything once the game is over"] }] }) });
  const done = await reviseForOutcome(ok.common);
  assert.ok(done.ok, JSON.stringify(done));
  assert.deepEqual(done.patch.jobs, ["J-3"]);
  assert.deepEqual(done.skipped, []);
});

test("once the owner sends J-2 back, the revision revises J-2 and only J-2, and the reviewer reads J-2 and only J-2", async () => {
  const records = await sentBack(RECORDS_NOW, PRD_NOW, "J-2");
  const j2 = prdJobs(PRD_NOW).find((j) => j.id === "J-2")!;
  const answer = JSON.stringify({ jobs: [{ id: "J-2", criteria: [...j2.criteria, "Every cell has an accessible name a screen reader announces"] }] });
  const w = world({ records, output: answer });
  const r = await reviseForOutcome(w.common);
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepEqual(r.patch.jobs, ["J-2"]);
  assert.equal(w.requests.length, 1);
  assert.ok(w.requests[0]!.prompt.includes(OPEN_NOW["J-2"][0]) || w.requests[0]!.prompt.includes("No criterion requires the board or cells to be acc"));
  assert.deepEqual(r.waiting.map((c) => c.id).sort(), ALL_WAITING.filter((id) => !(OPEN_NOW["J-2"] as readonly string[]).includes(id)));

  const other = world({ records, output: JSON.stringify({ jobs: [{ id: "J-3", criteria: ["x"] }] }) });
  const o = await reviseForOutcome(other.common);
  assert.equal(!o.ok && o.reason, REVISE_REFUSALS.notChallenged, "J-3 still waits for the owner");

  const rv = world({ records });
  const review = await reviewForOutcome(rv.common);
  assert.ok(review.ok, JSON.stringify(review));
  assert.deepEqual(review.jobs.map((j) => j.id), ["J-2"]);
  assert.equal(rv.requests.length, 1);
});

test("the tests reader asks GitHub for tests/<job>/ on main, with no credential", async () => {
  const calls: { url: string; headers: Record<string, string> }[] = [];
  const read = githubTestsReader(async (url: string, init?: { headers?: Record<string, string> }) => {
    calls.push({ url, headers: init?.headers ?? {} });
    if (url.includes("/tests/J-1?")) return new Response(JSON.stringify([{ name: "scaffold.test.ts", type: "file" }]), { status: 200 });
    if (url.includes("/tests/J-2?")) return new Response("[]", { status: 200 });
    if (url.includes("/tests/J-3?")) return new Response(JSON.stringify({ name: "J-3", type: "file", content: "" }), { status: 200 });
    if (url.includes("/tests/J-4?")) return new Response("", { status: 404 });
    return new Response("", { status: 500 });
  });
  assert.equal(await read(PRODUCT, "J-1"), true);
  assert.equal(await read(PRODUCT, "J-2"), false, "an empty folder is no tests");
  assert.equal(await read(PRODUCT, "J-3"), false, "a file named tests/J-3 is not a folder of tests");
  assert.equal(await read(PRODUCT, "J-4"), false);
  await assert.rejects(read(PRODUCT, "J-5"));
  assert.equal(calls[0]!.url, `https://api.github.com/repos/${PRODUCT}/contents/tests/J-1?ref=main`);
  for (const c of calls) assert.ok(!Object.keys(c.headers).some((h) => h.toLowerCase() === "authorization"));
  const before = calls.length;
  await assert.rejects(read(PRODUCT, "../x"));
  await assert.rejects(read("not a repo", "J-1"));
  await assert.rejects(read(PRODUCT, "J-1/../../graph.md"));
  assert.equal(calls.length, before, "nothing else is ever read");
});
