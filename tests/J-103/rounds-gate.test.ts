// ADR-0025 (PRD-001 J-103): the gate enforces the review rounds when it writes the product's records, reading the
// product's main and records itself; it trusts nothing the review job hands it.
//   - recording a review is refused, writing nothing, if it read a job with tests on the product's main ("tested"),
//     with evidence ("has_evidence"), or whose rounds are used ("last_revision", "waiting_for_owner", "rounds_used");
//   - a recorded review that opens or resolves anything leaves a review record naming the jobs it read;
//   - send-back: only the owner (the user who started the workflow, matched to this factory's owner), with a reason,
//     for a job waiting for the owner; it is one record in the product's records, and grants that job one more round;
//   - the revision the gate applies may not change a job whose challenges wait for the owner.
// No network calls: GitHub is faked (tests/J-106/records-fake.ts); the key is generated at run time.
// Locked once merged: an implementation pull request may not change it (ADR-0005).
//
// The implementation is src/gate/challenge-records.ts: challengeRecords(gateAppOptions) also returns
//   sendBack({ repository, job, by, reason }) -> { ok: true, commit? } | { ok: false, reason, detail }
// with src/reviewer/rounds.ts HOLDS as the reason codes of a refused review and SEND_BACK_REFUSALS for a send-back.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { challengeRecords, CHALLENGE_RECORD_REFUSALS } from "../../src/gate/challenge-records.ts";
import { RECORDS_REFUSALS } from "../../src/gate/product-records.ts";
import { revisionWriter } from "../../src/gate/revision-writer.ts";
import { REVISE_REFUSALS } from "../../src/product-owner/revise.ts";
import { HOLDS, REVIEW_RECORD, SEND_BACK_RECORD, SEND_BACK_REFUSALS } from "../../src/reviewer/rounds.ts";
import { prdJobs } from "../../src/reviewer/reviewer.ts";
import { parseProductJobs, productStore } from "../../src/build-job/product-jobs.ts";
import { appOptions, BRANCH, github, reader, writes } from "../J-106/records-fake.ts";
import { FACTORY, GRAPH, OUTCOME_FILE, PRD, PRD_PATH, PRODUCT, RECORDS } from "./tictactoe.ts";
import { OPEN_NOW, PRD_NOW, RECORDS_NOW } from "./tictactoe-now.ts";

const OWNER = FACTORY.split("/")[0]!;
const J1_TESTS = { "tests/J-1/scaffold.test.ts": "// J-1's tests\n" };
const sha256 = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");

function product(o: { prd?: string; records?: Record<string, string>; tests?: Record<string, string>; fetch?: (url: string, init?: any) => Promise<Response> } = {}) {
  const prd = o.prd ?? PRD_NOW;
  const g = github({ main: { "graph.md": GRAPH, [PRD_PATH]: prd, ...(o.tests ?? J1_TESTS) } });
  g.commitRecords(o.records ?? RECORDS_NOW, "the records as the factory left them");
  const options = { ...appOptions(g), ...(o.fetch ? { fetch: o.fetch as any } : {}) };
  return { g, gate: challengeRecords(options), jobs: prdJobs(prd) };
}
const review = (jobs: { id: string; title: string; criteria: string[] }[], challenges: { job: string; missing: string; why: string }[] = []) =>
  ({ repository: PRODUCT, outcome: OUTCOME_FILE, prd: PRD_PATH, jobs, challenges });
const store = async (g: ReturnType<typeof github>, prd: string) =>
  productStore(parseProductJobs(GRAPH, (p) => (p === PRD_PATH ? prd : undefined)), reader(g.recordsFiles()));

test("the gate refuses a review that read a job with tests on main, with evidence, or waiting for the owner; nothing is written", async () => {
  const cases: [string, ReturnType<typeof product>, (jobs: ReturnType<typeof prdJobs>) => ReturnType<typeof prdJobs>, string][] = [
    ["tests on main", product({ prd: PRD, records: RECORDS }), (j) => j, HOLDS.tested],
    ["evidence, no tests seen on main", product({ prd: PRD, records: RECORDS, tests: {} }), (j) => j, HOLDS.hasEvidence],
    ["only J-1, tested", product({ prd: PRD, records: RECORDS }), (j) => j.filter((x) => x.id === "J-1"), HOLDS.tested],
    ["waiting for the owner", product(), (j) => j.filter((x) => x.id !== "J-1"), HOLDS.waitingForOwner],
    ["one job waiting", product(), (j) => j.filter((x) => x.id === "J-5"), HOLDS.waitingForOwner],
  ];
  for (const [name, p, pick, reason] of cases) {
    const head = p.g.world.refs[BRANCH];
    const r = await p.gate.recordChallenges(review(pick(p.jobs), []));
    assert.equal(r.ok, false, name);
    assert.equal(!r.ok && r.reason, reason, `${name}: ${JSON.stringify(r)}`);
    assert.deepEqual(writes(p.g), [], name);
    assert.equal(p.g.world.refs[BRANCH], head, name);
  }
});

test("after one recorded review the gate records the next one, with a review record naming every job it read", async () => {
  const p = product({ prd: PRD, records: RECORDS });
  const jobs = p.jobs.filter((j) => j.id !== "J-1");
  const r = await p.gate.recordChallenges(review(jobs, [{ job: "J-3", missing: "A gap the first review missed", why: "w" }]));
  assert.ok(r.ok, JSON.stringify(r));
  assert.equal(r.opened.length, 1);
  const s = await store(p.g, PRD);
  const records = await s.listNodes({ graph: "exploration", kind: REVIEW_RECORD });
  assert.equal(records.length, 1);
  assert.deepEqual(records[0]!.payload?.["jobs"], ["J-2", "J-3", "J-4", "J-5", "J-6"]);

  // That was every job's second round: a third review of any of them is refused.
  const third = await p.gate.recordChallenges(review(jobs.filter((j) => j.id === "J-2"), []));
  assert.equal(!third.ok && third.reason, HOLDS.lastRevision);
});

test("only the owner, with a reason, sends back a job waiting for the owner, as one record; every refusal writes nothing", async () => {
  const p = product();
  const head = p.g.world.refs[BRANCH];
  const cases: [string, { repository: string; job: string; by: string; reason: string }, string][] = [
    ["someone else", { repository: PRODUCT, job: "J-2", by: "someone", reason: "r" }, SEND_BACK_REFUSALS.notOwner],
    ["the gate's bot", { repository: PRODUCT, job: "J-2", by: "factory-gate-tjgionet[bot]", reason: "r" }, SEND_BACK_REFUSALS.notOwner],
    ["no reason", { repository: PRODUCT, job: "J-2", by: OWNER, reason: " " }, SEND_BACK_REFUSALS.noReason],
    ["a job the graph does not have", { repository: PRODUCT, job: "J-9", by: OWNER, reason: "r" }, SEND_BACK_REFUSALS.unknownJob],
    ["a tested job", { repository: PRODUCT, job: "J-1", by: OWNER, reason: "r" }, SEND_BACK_REFUSALS.notWaiting],
    ["not a job ID", { repository: PRODUCT, job: "J-2; rm", by: OWNER, reason: "r" }, CHALLENGE_RECORD_REFUSALS.badRequest],
    ["a challenge ID", { repository: PRODUCT, job: OPEN_NOW["J-2"][0], by: OWNER, reason: "r" }, CHALLENGE_RECORD_REFUSALS.badRequest],
    ["a reason with control characters", { repository: PRODUCT, job: "J-2", by: OWNER, reason: "r\u0000" }, CHALLENGE_RECORD_REFUSALS.badRequest],
    ["a reason too long", { repository: PRODUCT, job: "J-2", by: OWNER, reason: "r".repeat(1001) }, CHALLENGE_RECORD_REFUSALS.badRequest],
    ["this factory repository", { repository: FACTORY, job: "J-2", by: OWNER, reason: "r" }, RECORDS_REFUSALS.factoryRepository],
  ];
  for (const [name, d, reason] of cases) {
    const r = await p.gate.sendBack(d);
    assert.equal(!r.ok && r.reason, reason, `${name}: ${JSON.stringify(r)}`);
  }
  assert.deepEqual(writes(p.g), []);
  assert.equal(p.g.world.refs[BRANCH], head);

  const sent = await p.gate.sendBack({ repository: PRODUCT, job: "J-2", by: OWNER, reason: "Screen-reader names are in scope" });
  assert.ok(sent.ok, JSON.stringify(sent));
  assert.equal(sent.commit, p.g.world.refs[BRANCH]);
  assert.ok(p.g.recordsFiles()!["state/nodes.jsonl"]!.startsWith(RECORDS_NOW["state/nodes.jsonl"]!), "appended, never rewritten");
  const s = await store(p.g, PRD_NOW);
  const records = await s.listNodes({ graph: "exploration", kind: SEND_BACK_RECORD });
  assert.equal(records.length, 1);
  assert.deepEqual(records[0]!.payload, { jobId: "J-2", by: OWNER, reason: "Screen-reader names are in scope", at: "2026-12-19T18:00:00.000Z" });

  // Its extra round is unused, so it is not waiting: a second send-back is refused.
  const again = await p.gate.sendBack({ repository: PRODUCT, job: "J-2", by: OWNER, reason: "again" });
  assert.equal(!again.ok && again.reason, SEND_BACK_REFUSALS.notWaiting);
});

test("a job with tests on main is not sent back, even with its challenges open", async () => {
  const p = product({ tests: { ...J1_TESTS, "tests/J-4/bot.test.ts": "// J-4's tests\n" } });
  const r = await p.gate.sendBack({ repository: PRODUCT, job: "J-4", by: OWNER, reason: "r" });
  assert.equal(!r.ok && r.reason, SEND_BACK_REFUSALS.notWaiting);
  assert.deepEqual(writes(p.g), []);
});

test("only a folder of tests on main counts; a failed read of tests/ refuses rather than guessing", async () => {
  // A file named tests/J-1 is not J-1's tests: J-1 is still held, by its evidence.
  const file = product({ prd: PRD, records: RECORDS, tests: { "tests/J-1": "not a folder\n" } });
  const r = await file.gate.recordChallenges(review(file.jobs.filter((j) => j.id === "J-1"), []));
  assert.equal(!r.ok && r.reason, HOLDS.hasEvidence);

  // GitHub failing to answer for tests/J-2 is an error, not "no tests".
  const g0 = product({ prd: PRD, records: RECORDS });
  const failing = product({
    prd: PRD, records: RECORDS,
    fetch: async (url: string, init?: any) => (new URL(url).pathname.endsWith("/contents/tests/J-2") ? new Response("", { status: 502 }) : g0.g.fetch(url, init)),
  });
  await assert.rejects(failing.gate.recordChallenges(review(failing.jobs.filter((j) => j.id === "J-2"), [])));
  assert.deepEqual(writes(g0.g), []);
});

test("a sent-back job gets exactly one more recorded review; the other jobs still wait", async () => {
  const p = product();
  assert.ok((await p.gate.sendBack({ repository: PRODUCT, job: "J-2", by: OWNER, reason: "one more" })).ok);
  const others = await p.gate.recordChallenges(review(p.jobs.filter((j) => j.id === "J-3"), []));
  assert.equal(!others.ok && others.reason, HOLDS.waitingForOwner);

  // The product owner revises J-2 (merged to main); the reviewer reads it once more and raises another gap.
  const j2 = p.jobs.find((j) => j.id === "J-2")!;
  const revised = PRD_NOW.replace(j2.criteria.at(-1)!, `${j2.criteria.at(-1)!}\n- Every cell has an accessible name`);
  p.g.world.main = { ...p.g.world.main, [PRD_PATH]: revised };
  const newJ2 = prdJobs(revised).find((j) => j.id === "J-2")!;
  const r = await p.gate.recordChallenges(review([newJ2], [{ job: "J-2", missing: "Names are read in the child's language", why: "w" }]));
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepEqual(r.resolved, [...OPEN_NOW["J-2"]]);
  assert.equal(r.opened.length, 1);
  // That was its extra round: the product owner's last revision settles the new gap (J-236).
  const after = await p.gate.recordChallenges(review([newJ2], []));
  assert.equal(!after.ok && after.reason, HOLDS.lastRevision);
});

test("a review of a job whose rounds are used and whose challenges were all dismissed is refused as rounds_used", async () => {
  const p = product();
  for (const id of OPEN_NOW["J-6"]) {
    assert.ok((await p.gate.dismiss({ repository: PRODUCT, challenge: id, by: OWNER, reason: "out of scope" })).ok);
  }
  const r = await p.gate.recordChallenges(review(p.jobs.filter((j) => j.id === "J-6"), []));
  assert.equal(!r.ok && r.reason, HOLDS.roundsUsed);
  const s = await p.gate.sendBack({ repository: PRODUCT, job: "J-6", by: OWNER, reason: "r" });
  assert.equal(!s.ok && s.reason, SEND_BACK_REFUSALS.notWaiting, "nothing waits on it");
});

test("the gate does not apply a revision of a job waiting for the owner; after a send-back it does", async () => {
  const p = product();
  const j3 = p.jobs.find((j) => j.id === "J-3")!;
  const content = PRD_NOW.replace(`- ${j3.criteria.at(-1)!}`, `- ${j3.criteria.at(-1)!}\n- A tap during the bot's move does nothing`);
  const patch = { repository: PRODUCT, outcome: OUTCOME_FILE, prd: PRD_PATH, basePrdSha256: sha256(PRD_NOW), jobs: ["J-3"], content };
  const writer = revisionWriter(appOptions(p.g));
  await assert.rejects(writer.apply(patch), (e: Error) => e.message.startsWith(`${REVISE_REFUSALS.notChallenged}:`));
  assert.deepEqual(writes(p.g), []);

  assert.ok((await p.gate.sendBack({ repository: PRODUCT, job: "J-3", by: OWNER, reason: "one more" })).ok);
  const url = await writer.apply(patch);
  assert.match(url, /\/pull\/\d+$/);
});
