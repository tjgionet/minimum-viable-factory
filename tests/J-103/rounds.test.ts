// ADR-0025 (PRD-001 J-103): the reviewer reviews only untested jobs, for at most two rounds; then the owner decides.
// Counted by code from the product's records, never kept anywhere else:
//   - a round of a job is one recorded review that read it. recordReview leaves a review record naming every job it
//     read whenever it opens or resolves a challenge; a review that changes nothing is not recorded and is no round.
//     Reviews recorded before that record existed count by their time ("at"): the challenges they opened on the job,
//     and the job's challenges they resolved;
//   - a job with tests on main ("tested") or evidence ("has_evidence") is held; after its second round it is held
//     too: "waiting_for_owner" while criteria challenges are open on it (they are listed, with their IDs), otherwise
//     "rounds_used";
//   - only the owner, with a reason, sends a waiting job back; that grants it one more round, counted from then.
// No network, AWS, Bedrock or GitHub calls. Locked once merged: an implementation pull request may not change it
// (ADR-0005).
//
// The implementation is src/reviewer/rounds.ts. It exports:
//   ROUND_LIMIT = 2
//   HOLDS { tested: "tested", hasEvidence: "has_evidence", roundsUsed: "rounds_used", waitingForOwner: "waiting_for_owner" }
//   SEND_BACK_REFUSALS { unknownJob: "unknown_job", notOwner: "not_owner", noReason: "no_reason", notWaiting: "not_waiting" }
//   REVIEW_RECORD = "review", SEND_BACK_RECORD = "send-back"   the kinds of the records (exploration nodes)
//   countRounds(store, jobIds) -> Map<job, { rounds, sentBack, sinceSentBack, used }>
//   reviewHolds(store, jobIds, tested: Set<job>) -> { held: Map<job, Hold>, waiting: { id, job, missing }[] }
//   sendBack(store, jobId, { by, reason, at }, { owner, tested? }) -> { ok: true, id } | { ok: false, reason, detail }
//   holdsSummary(skipped: { job, reason }[], waiting) -> string[]   the step summary's lines
import { test } from "node:test";
import assert from "node:assert/strict";
import { MemoryGraphStore } from "../../src/store/memory.ts";
import { recordReview, dismissChallenge, openChallenges } from "../../src/reviewer/challenges.ts";
import {
  countRounds, HOLDS, holdsSummary, REVIEW_RECORD, reviewHolds, ROUND_LIMIT, SEND_BACK_RECORD, SEND_BACK_REFUSALS, sendBack,
} from "../../src/reviewer/rounds.ts";
import { parseProductJobs, productStore } from "../../src/build-job/product-jobs.ts";
import type { Challenge, ReviewedJob } from "../../src/reviewer/reviewer.ts";
import { GRAPH, PRD_PATH } from "./tictactoe.ts";
import { OPEN_NOW, PRD_NOW, RECORDS_NOW } from "./tictactoe-now.ts";

const OWNER = "tjgionet";
const at = (n: number) => new Date(Date.UTC(2026, 11, 19, 12, n));
const J1: ReviewedJob = { id: "J-1", title: "Add a todo", criteria: ["`todo add <text>` stores the todo"] };
const J2: ReviewedJob = { id: "J-2", title: "List todos", criteria: ["`todo list` prints every todo"] };
const gap = (job: string, missing: string): Challenge => ({ job, missing, why: "The outcome needs it." });
const v = (job: ReviewedJob, n: number): ReviewedJob => ({ ...job, criteria: [...job.criteria, `revision ${n}`] });

async function product() {
  const s = new MemoryGraphStore();
  for (const j of [J1, J2]) await s.addNode({ id: j.id, graph: "prd", kind: "job", title: j.title });
  return s;
}
const none = new Set<string>();

test("the limit is two rounds", () => {
  assert.equal(ROUND_LIMIT, 2);
});

test("a recorded review leaves a review record naming every job it read; a review that changes nothing leaves none", async () => {
  const s = await product();
  const r = await recordReview(s, { jobs: [J1, J2], challenges: [gap("J-1", "empty text")] }, at(0));
  assert.ok(r.ok);
  const reviews = await s.listNodes({ graph: "exploration", kind: REVIEW_RECORD });
  assert.equal(reviews.length, 1);
  assert.deepEqual(reviews[0]!.payload, { jobs: ["J-1", "J-2"], at: at(0).toISOString() });
  assert.equal(REVIEW_RECORD, "review");

  // The same review again opens and resolves nothing: nothing is written, and it is no round.
  const before = (await s.listNodes({})).length;
  const again = await recordReview(s, { jobs: [J1, J2], challenges: [gap("J-1", "empty text")] }, at(1));
  assert.ok(again.ok);
  assert.equal((await s.listNodes({})).length, before);
  assert.equal((await countRounds(s, ["J-1"])).get("J-1")!.rounds, 1);

  // A review that raises nothing on clean criteria writes nothing either.
  const clean = await product();
  assert.ok((await recordReview(clean, { jobs: [J1, J2], challenges: [] }, at(0))).ok);
  assert.deepEqual(await clean.listNodes({ graph: "exploration" }), []);
});

test("a round is one recorded review that read the job, also when it raised nothing on it", async () => {
  const s = await product();
  await recordReview(s, { jobs: [J1, J2], challenges: [gap("J-1", "empty text")] }, at(0));
  let r = await countRounds(s, ["J-1", "J-2"]);
  assert.deepEqual(r.get("J-1"), { rounds: 1, sentBack: 0, sinceSentBack: 1, used: false });
  assert.deepEqual(r.get("J-2"), { rounds: 1, sentBack: 0, sinceSentBack: 1, used: false }, "J-2 was read, and nothing was raised on it");

  // Round two: J-1 was revised; the review resolves its challenge and raises a finer one. Only J-1 is read.
  await recordReview(s, { jobs: [v(J1, 1)], challenges: [gap("J-1", "very long text")] }, at(1));
  r = await countRounds(s, ["J-1", "J-2"]);
  assert.deepEqual(r.get("J-1"), { rounds: 2, sentBack: 0, sinceSentBack: 2, used: true });
  assert.deepEqual(r.get("J-2"), { rounds: 1, sentBack: 0, sinceSentBack: 1, used: false });
});

test("after its second round a job's open challenges wait for the owner, listed by ID; the reviewer and the revision hold it", async () => {
  const s = await product();
  await recordReview(s, { jobs: [J1, J2], challenges: [gap("J-1", "empty text")] }, at(0));
  let h = await reviewHolds(s, ["J-1", "J-2"], none);
  assert.deepEqual([...h.held], [], "one round: nothing is held");
  assert.deepEqual(h.waiting, []);

  const second = await recordReview(s, { jobs: [v(J1, 1), J2], challenges: [gap("J-1", "very long text"), gap("J-1", "unicode text")] }, at(1));
  assert.ok(second.ok);
  h = await reviewHolds(s, ["J-1", "J-2"], none);
  assert.deepEqual([...h.held], [["J-1", HOLDS.waitingForOwner], ["J-2", HOLDS.roundsUsed]]);
  assert.deepEqual(h.waiting, [
    { id: second.opened[0], job: "J-1", missing: "very long text" },
    { id: second.opened[1], job: "J-1", missing: "unicode text" },
  ]);
  assert.deepEqual((await openChallenges(s, "J-1")).map((n) => n.id).sort(), [...second.opened].sort(), "nothing dismissed them");

  // The owner dismisses one; the other still waits. Dismissing both leaves J-1's rounds used, and nothing waiting.
  assert.ok((await dismissChallenge(s, second.opened[0]!, { by: OWNER, reason: "out of scope", at: at(2) }, { owner: OWNER })).ok);
  h = await reviewHolds(s, ["J-1"], none);
  assert.deepEqual([...h.held], [["J-1", HOLDS.waitingForOwner]]);
  assert.deepEqual(h.waiting.map((w) => w.id), [second.opened[1]]);
  assert.ok((await dismissChallenge(s, second.opened[1]!, { by: OWNER, reason: "out of scope", at: at(3) }, { owner: OWNER })).ok);
  h = await reviewHolds(s, ["J-1"], none);
  assert.deepEqual([...h.held], [["J-1", HOLDS.roundsUsed]]);
  assert.deepEqual(h.waiting, []);
  assert.equal((await countRounds(s, ["J-1"])).get("J-1")!.rounds, 2, "a dismissal is not a round");
});

test("a job with tests on main or with evidence is held, before its rounds are counted", async () => {
  const s = await product();
  await recordReview(s, { jobs: [J1, J2], challenges: [gap("J-1", "a"), gap("J-2", "b")] }, at(0));
  await recordReview(s, { jobs: [v(J1, 1), v(J2, 1)], challenges: [gap("J-1", "c"), gap("J-2", "d")] }, at(1));
  await s.addNode({ id: "tests/J-2/list.test.ts", graph: "exploration", kind: "test", title: "list" });
  await s.addEdge({ src: "tests/J-2/list.test.ts", dst: "J-2", kind: "proves" });
  let h = await reviewHolds(s, ["J-1", "J-2"], new Set(["J-1"]));
  assert.deepEqual([...h.held], [["J-1", HOLDS.tested], ["J-2", HOLDS.waitingForOwner]], "a proving test with no evidence is not evidence");
  assert.deepEqual(h.waiting.map((w) => w.job), ["J-2"], "a tested job's challenges are not listed as waiting");

  await s.recordEvidence({ testNode: "tests/J-2/list.test.ts", checkType: "integration", passed: false, runAt: at(2), commit: "c".repeat(40) });
  h = await reviewHolds(s, ["J-1", "J-2"], none);
  assert.deepEqual([...h.held], [["J-1", HOLDS.waitingForOwner], ["J-2", HOLDS.hasEvidence]], "failing evidence is evidence too");

  // Untested, unreviewed jobs are not held.
  const fresh = await product();
  await fresh.addNode({ id: "tests/J-1/a.test.ts", graph: "exploration", kind: "test", title: "a" });
  await fresh.addEdge({ src: "tests/J-1/a.test.ts", dst: "J-2", kind: "proves" });
  await fresh.recordEvidence({ testNode: "tests/J-1/a.test.ts", checkType: "integration", passed: true, runAt: at(0), commit: "c".repeat(40) });
  assert.deepEqual([...(await reviewHolds(fresh, ["J-1", "J-2"], new Set(["J-3"]))).held], [["J-2", HOLDS.hasEvidence]]);
});

test("only the owner, with a reason, sends back only a job waiting for the owner; it grants one more round, counted from then", async () => {
  const s = await product();
  const first = await recordReview(s, { jobs: [J1, J2], challenges: [gap("J-1", "a")] }, at(0));
  assert.ok(first.ok);
  const early = await sendBack(s, "J-1", { by: OWNER, reason: "r", at: at(1) }, { owner: OWNER });
  assert.equal(!early.ok && early.reason, SEND_BACK_REFUSALS.notWaiting, "one round: not waiting yet");

  const second = await recordReview(s, { jobs: [v(J1, 1), J2], challenges: [gap("J-1", "b")] }, at(2));
  assert.ok(second.ok);
  const count = async () => (await s.listNodes({})).length;
  const before = await count();
  const refusals: [string, Parameters<typeof sendBack>, string][] = [
    ["someone else", [s, "J-1", { by: "someone", reason: "r", at: at(3) }, { owner: OWNER }], SEND_BACK_REFUSALS.notOwner],
    ["no one", [s, "J-1", { by: "", reason: "r", at: at(3) }, { owner: OWNER }], SEND_BACK_REFUSALS.notOwner],
    ["no owner known", [s, "J-1", { by: "", reason: "r", at: at(3) }, { owner: " " }], SEND_BACK_REFUSALS.notOwner],
    ["no reason", [s, "J-1", { by: OWNER, reason: "  ", at: at(3) }, { owner: OWNER }], SEND_BACK_REFUSALS.noReason],
    ["not a job", [s, "J-9", { by: OWNER, reason: "r", at: at(3) }, { owner: OWNER }], SEND_BACK_REFUSALS.unknownJob],
    ["a challenge, not a job", [s, second.opened[0]!, { by: OWNER, reason: "r", at: at(3) }, { owner: OWNER }], SEND_BACK_REFUSALS.unknownJob],
    ["rounds used, nothing open", [s, "J-2", { by: OWNER, reason: "r", at: at(3) }, { owner: OWNER }], SEND_BACK_REFUSALS.notWaiting],
    ["tested", [s, "J-1", { by: OWNER, reason: "r", at: at(3) }, { owner: OWNER, tested: new Set(["J-1"]) }], SEND_BACK_REFUSALS.notWaiting],
  ];
  for (const [name, args, reason] of refusals) {
    const r = await sendBack(...args);
    assert.equal(!r.ok && r.reason, reason, `${name}: ${JSON.stringify(r)}`);
  }
  assert.equal(await count(), before, "a refusal writes nothing");

  const sent = await sendBack(s, "J-1", { by: "TJGionet", reason: "The finer gap matters for this child", at: at(3) }, { owner: OWNER });
  assert.ok(sent.ok, JSON.stringify(sent));
  const record = await s.getNode(sent.id);
  assert.equal(record?.kind, SEND_BACK_RECORD);
  assert.equal(record?.graph, "exploration");
  assert.deepEqual(record?.payload, { jobId: "J-1", by: "TJGionet", reason: "The finer gap matters for this child", at: at(3).toISOString() });
  assert.deepEqual(await s.listEdges({ kind: "challenges", src: sent.id }), [], "a send-back is not a challenge");
  assert.deepEqual(await countRounds(s, ["J-1"]).then((m) => m.get("J-1")), { rounds: 2, sentBack: 1, sinceSentBack: 0, used: false });
  assert.deepEqual([...(await reviewHolds(s, ["J-1"], none)).held], [], "J-1 may be revised and reviewed once more");
  const twice = await sendBack(s, "J-1", { by: OWNER, reason: "again", at: at(4) }, { owner: OWNER });
  assert.equal(!twice.ok && twice.reason, SEND_BACK_REFUSALS.notWaiting, "not waiting while its extra round is unused");

  // The extra round: J-1 is revised and reviewed once more; a gap still open waits for the owner again.
  const third = await recordReview(s, { jobs: [v(J1, 2)], challenges: [gap("J-1", "c")] }, at(5));
  assert.ok(third.ok);
  assert.deepEqual(await countRounds(s, ["J-1"]).then((m) => m.get("J-1")), { rounds: 3, sentBack: 1, sinceSentBack: 1, used: true });
  const h = await reviewHolds(s, ["J-1"], none);
  assert.deepEqual([...h.held], [["J-1", HOLDS.waitingForOwner]]);
  assert.deepEqual(h.waiting.map((w) => w.id), third.opened);
  assert.ok((await sendBack(s, "J-1", { by: OWNER, reason: "once more", at: at(6) }, { owner: OWNER })).ok, "and the owner may send it back again");
  assert.deepEqual(await countRounds(s, ["J-1"]).then((m) => m.get("J-1")), { rounds: 3, sentBack: 2, sinceSentBack: 0, used: false });
});

test("a review that only resolves is recorded too, and is a round for every job it read", async () => {
  const s = await product();
  const first = await recordReview(s, { jobs: [J1, J2], challenges: [gap("J-1", "a")] }, at(0));
  assert.ok(first.ok);
  const second = await recordReview(s, { jobs: [v(J1, 1), J2], challenges: [] }, at(1));
  assert.ok(second.ok);
  assert.deepEqual(second.resolved, first.opened);
  assert.deepEqual(second.opened, []);
  const r = await countRounds(s, ["J-1", "J-2"]);
  assert.equal(r.get("J-1")!.rounds, 2);
  assert.equal(r.get("J-2")!.rounds, 2, "J-2 was read in both recorded reviews");
  assert.deepEqual([...(await reviewHolds(s, ["J-1", "J-2"], none)).held], [["J-1", HOLDS.roundsUsed], ["J-2", HOLDS.roundsUsed]]);
});

test("only open criteria challenges wait for the owner; another kind of challenge is not listed and cannot be sent back", async () => {
  const s = await product();
  await recordReview(s, { jobs: [J1, J2], challenges: [gap("J-1", "a")] }, at(0));
  await recordReview(s, { jobs: [v(J1, 1), J2], challenges: [] }, at(1));
  await s.addNode({ id: "split-1", graph: "exploration", kind: "finding", title: "split J-2", payload: { jobId: "J-2" } });
  await s.addEdge({ src: "split-1", dst: "J-2", kind: "challenges" });
  const h = await reviewHolds(s, ["J-1", "J-2"], none);
  assert.deepEqual([...h.held], [["J-1", HOLDS.roundsUsed], ["J-2", HOLDS.roundsUsed]]);
  assert.deepEqual(h.waiting, []);
  const r = await sendBack(s, "J-2", { by: OWNER, reason: "r", at: at(2) }, { owner: OWNER });
  assert.equal(!r.ok && r.reason, SEND_BACK_REFUSALS.notWaiting);
});

test("a send-back of one job grants nothing to another", async () => {
  const s = await product();
  await recordReview(s, { jobs: [J1, J2], challenges: [gap("J-1", "a"), gap("J-2", "b")] }, at(0));
  await recordReview(s, { jobs: [v(J1, 1), v(J2, 1)], challenges: [gap("J-1", "c"), gap("J-2", "d")] }, at(1));
  assert.ok((await sendBack(s, "J-1", { by: OWNER, reason: "r", at: at(2) }, { owner: OWNER })).ok);
  assert.deepEqual([...(await reviewHolds(s, ["J-1", "J-2"], none)).held], [["J-2", HOLDS.waitingForOwner]]);
});

test("rounds recorded before the review record existed count by their time, from the challenges opened and resolved", async () => {
  const s = await product();
  const finding = (id: string, job: string, when: Date) => s.addNode({
    id, graph: "exploration", kind: "finding", title: id, payload: { challenge: "criteria", jobId: job, missing: id, why: "w", criteria: [], at: when.toISOString() },
  }).then(() => s.addEdge({ src: id, dst: job, kind: "challenges" }));
  const resolution = (id: string, of: string, when: Date, by = "product-owner") => s.addNode({
    id, graph: "exploration", kind: "challenge-resolution", title: id, payload: { challengeId: of, by, criteria: [], at: when.toISOString() },
  }).then(() => s.addEdge({ src: id, dst: of, kind: "supersedes" })).then(() => s.setStatus(of, "superseded"));
  // Review 0 opens two on J-1; review 1 resolves them (raising nothing); review 2 opens one on J-2.
  await finding("f1", "J-1", at(0));
  await finding("f2", "J-1", at(0));
  assert.equal((await countRounds(s, ["J-1"])).get("J-1")!.rounds, 1, "two challenges of one review are one round");
  await resolution("r1", "f1", at(1));
  await resolution("r2", "f2", at(1));
  await finding("f3", "J-2", at(2));
  // A dismissal is the owner's, not a review: it is no round.
  await resolution("d3", "f3", at(3), OWNER);
  const r = await countRounds(s, ["J-1", "J-2"]);
  assert.equal(r.get("J-1")!.rounds, 2);
  assert.equal(r.get("J-1")!.used, true);
  assert.equal(r.get("J-2")!.rounds, 1);
  // A finding of another kind is no round.
  await s.addNode({ id: "split", graph: "exploration", kind: "finding", title: "split", payload: { jobId: "J-2", at: at(4).toISOString() } });
  assert.equal((await countRounds(s, ["J-2"])).get("J-2")!.rounds, 1);
});

test("tjgionet/tictactoe now: J-1 is tested, and every challenge on J-2 to J-6 waits for the owner", async () => {
  const jobs = parseProductJobs(GRAPH, (p) => (p === PRD_PATH ? PRD_NOW : undefined));
  const store = await productStore(jobs, (f) => RECORDS_NOW[`state/${f}`]);
  const ids = jobs.map((j) => j.id);
  const rounds = await countRounds(store, ids);
  for (const job of ["J-2", "J-3", "J-4", "J-5", "J-6"]) {
    assert.ok(rounds.get(job)!.rounds >= 4, `${job}: ${JSON.stringify(rounds.get(job))}`);
    assert.equal(rounds.get(job)!.used, true, job);
  }
  assert.equal(rounds.get("J-2")!.rounds, 5, "J-2 was challenged in all five reviews");
  const h = await reviewHolds(store, ids, new Set(["J-1"]));
  assert.deepEqual([...h.held], [
    ["J-1", HOLDS.tested], ["J-2", HOLDS.waitingForOwner], ["J-3", HOLDS.waitingForOwner], ["J-4", HOLDS.waitingForOwner],
    ["J-5", HOLDS.waitingForOwner], ["J-6", HOLDS.waitingForOwner],
  ]);
  assert.deepEqual(h.waiting.map((w) => w.id).sort(), Object.values(OPEN_NOW).flat().sort());
  for (const w of h.waiting) assert.ok((OPEN_NOW[w.job as keyof typeof OPEN_NOW] as readonly string[]).includes(w.id), w.id);
  // Without its tests on main, J-1 is still held: it has evidence.
  assert.equal((await reviewHolds(store, ids, none)).held.get("J-1"), HOLDS.hasEvidence);
});

test("the step summary lists the held jobs and every challenge waiting for the owner, by ID", () => {
  const lines = holdsSummary(
    [{ job: "J-1", reason: HOLDS.tested }, { job: "J-2", reason: HOLDS.waitingForOwner }],
    [{ id: "1c2a464b-85b4-4d2a-b034-7491f9e4a41e", job: "J-2", missing: "Cells | announced\nto a screen reader" }],
  );
  const text = lines.join("\n");
  assert.match(text, /J-1 \(`tested`\)/);
  assert.match(text, /J-2 \(`waiting_for_owner`\)/);
  assert.match(text, /\| `1c2a464b-85b4-4d2a-b034-7491f9e4a41e` \| J-2 \| Cells \\\| announced to a screen reader \|/);
  assert.match(text, /dismiss/);
  assert.match(text, /send-back/);
  assert.deepEqual(holdsSummary([], []), []);
  assert.doesNotMatch(holdsSummary([{ job: "J-1", reason: HOLDS.tested }], []).join("\n"), /waiting for the owner/);
});
