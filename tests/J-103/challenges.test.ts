// J-103: A challenge holds its job back until the product owner resolves it or the owner dismisses it
// (PRD-001; ADR-0005, ADR-0022; kit E1).
// The reviewer writes nothing: its checked challenges are recorded by code, in the product's own records (ADR-0022
// point 3: a product's state lives in its own repository), with the same representation every other challenge has:
// an open "finding" node in the exploration graph, and a "challenges" edge from it to the job. The frontier and the
// proof query already skip a job with an open challenge.
// A challenge closes in one of two ways, each kept as a record:
//   resolved: the product owner changed the job's criteria, and the reviewer read the new criteria (the next review
//     of the job resolves its open criteria challenges raised against other criteria, then records what it raises);
//   dismissed: by the owner only, with a reason.
// No network, AWS, Bedrock or GitHub calls.
// Locked once merged: an implementation pull request may not change it (ADR-0005).
//
// The implementation is src/reviewer/challenges.ts. It exports:
//   CHALLENGE_REFUSALS  { unknownJob: "unknown_job", notAChallenge: "not_a_challenge", notOpen: "not_open",
//                         notOwner: "not_owner", noReason: "no_reason" }
//   recordReview(store, { jobs, challenges }, at) -> Promise<{ ok: true, opened: string[], resolved: string[] } | { ok: false, reason, detail }>
//       jobs: the ReviewedJob[] the reviewer read; challenges: its checked Challenge[]. opened and resolved are
//       challenge node ids. A refusal writes nothing.
//   openChallenges(store, jobId) -> Promise<GraphNode[]>     the open challenge nodes on a job
//   dismissChallenge(store, challengeId, { by, reason, at }, { owner }) -> Promise<{ ok: true } | { ok: false, reason, detail }>
import { test } from "node:test";
import assert from "node:assert/strict";
import { MemoryGraphStore } from "../../src/store/memory.ts";
import { frontierJobs } from "../../src/coordinator/frontier.ts";
import { provenJobIds } from "../../src/proof/proven.ts";
import { CHALLENGE_REFUSALS, recordReview, openChallenges, dismissChallenge } from "../../src/reviewer/challenges.ts";
import type { ReviewedJob, Challenge } from "../../src/reviewer/reviewer.ts";

const NOW = new Date("2026-12-19T12:00:00Z");
const LATER = new Date("2026-12-20T12:00:00Z");
const REQ = ["integration"] as const;
const OWNER = "tjgionet";

const J1: ReviewedJob = { id: "J-1", title: "Add a todo", criteria: ["`todo add <text>` stores the todo"] };
const J1_FIXED: ReviewedJob = { ...J1, criteria: [...J1.criteria, "`todo add` with empty text stores nothing and exits 1"] };
const J2: ReviewedJob = { id: "J-2", title: "List todos", criteria: ["`todo list` prints every todo"] };
const EMPTY: Challenge = { job: "J-1", missing: "Adding a todo with no text", why: "The outcome refuses empty todos; no criterion says so." };

/** A product's store: J-1 and J-2 (J-2 requires J-1), as the product's graph has them. */
async function product() {
  const s = new MemoryGraphStore();
  for (const j of [J1, J2]) await s.addNode({ id: j.id, graph: "prd", kind: "job", title: j.title });
  await s.addEdge({ src: "J-2", dst: "J-1", kind: "requires" });
  return s;
}

test("a recorded challenge is an open finding that challenges its job, and keeps the job off the frontier", async () => {
  const s = await product();
  assert.deepEqual(await frontierJobs(s, REQ, NOW), ["J-1"]);

  const r = await recordReview(s, { jobs: [J1, J2], challenges: [EMPTY] }, NOW);
  assert.ok(r.ok, JSON.stringify(r));
  assert.equal(r.opened.length, 1);
  assert.deepEqual(r.resolved, []);

  const node = await s.getNode(r.opened[0]!);
  assert.equal(node?.kind, "finding");
  assert.equal(node?.graph, "exploration");
  assert.equal(node?.status, "open");
  assert.equal(node?.payload?.["jobId"], "J-1");
  assert.equal(node?.payload?.["missing"], EMPTY.missing);
  assert.equal(node?.payload?.["why"], EMPTY.why);
  assert.deepEqual(await s.listEdges({ kind: "challenges", src: r.opened[0]! }), [{ src: r.opened[0]!, dst: "J-1", kind: "challenges" }]);
  assert.deepEqual((await openChallenges(s, "J-1")).map((n) => n.id), r.opened);
  assert.deepEqual(await openChallenges(s, "J-2"), []);

  assert.deepEqual(await frontierJobs(s, REQ, NOW), [], "J-1 is challenged, and J-2 needs J-1");
  assert.ok(!(await provenJobIds(s, REQ, NOW)).includes("J-1"));
});

test("a review that raises nothing leaves the job on the frontier", async () => {
  const s = await product();
  const r = await recordReview(s, { jobs: [J1_FIXED, J2], challenges: [] }, NOW);
  assert.ok(r.ok);
  assert.deepEqual(r.opened, []);
  assert.deepEqual(await frontierJobs(s, REQ, NOW), ["J-1"]);
});

test("the product owner resolves a challenge by changing the criteria; the next review records the resolution", async () => {
  const s = await product();
  const first = await recordReview(s, { jobs: [J1, J2], challenges: [EMPTY] }, NOW);
  assert.ok(first.ok);
  const id = first.opened[0]!;

  // The same criteria, reviewed again: the challenge stays open, and is not raised twice.
  const again = await recordReview(s, { jobs: [J1, J2], challenges: [EMPTY] }, LATER);
  assert.ok(again.ok);
  assert.deepEqual(again.resolved, []);
  assert.deepEqual(again.opened, []);
  assert.deepEqual((await openChallenges(s, "J-1")).map((n) => n.id), [id]);
  assert.deepEqual(await frontierJobs(s, REQ, LATER), []);

  // The criteria changed, and the reviewer raises nothing on them: resolved, and J-1 is back on the frontier.
  const fixed = await recordReview(s, { jobs: [J1_FIXED, J2], challenges: [] }, LATER);
  assert.ok(fixed.ok);
  assert.deepEqual(fixed.resolved, [id]);
  assert.notEqual((await s.getNode(id))?.status, "open");
  assert.deepEqual(await openChallenges(s, "J-1"), []);
  assert.deepEqual(await frontierJobs(s, REQ, LATER), ["J-1"]);

  // The resolution is a record that names the challenge, who resolved it, and the criteria it was resolved with.
  const by = await s.listEdges({ kind: "supersedes", dst: id });
  assert.equal(by.length, 1);
  const resolution = await s.getNode(by[0]!.src);
  assert.equal(resolution?.payload?.["by"], "product-owner");
  assert.deepEqual(resolution?.payload?.["criteria"], J1_FIXED.criteria);
});

test("criteria reworded, with the same number of lines, count as changed", async () => {
  const s = await product();
  const first = await recordReview(s, { jobs: [J1], challenges: [EMPTY] }, NOW);
  assert.ok(first.ok);
  const reworded: ReviewedJob = { ...J1, criteria: ["`todo add <text>` stores the todo; empty text exits 1 and stores nothing"] };
  const second = await recordReview(s, { jobs: [reworded], challenges: [] }, LATER);
  assert.ok(second.ok);
  assert.deepEqual(second.resolved, first.opened);
  assert.deepEqual(await frontierJobs(s, REQ, LATER), ["J-1"]);
});

test("changed criteria that still leave something out: the old challenge is resolved and the new one holds the job", async () => {
  const s = await product();
  const first = await recordReview(s, { jobs: [J1, J2], challenges: [EMPTY] }, NOW);
  assert.ok(first.ok);
  const other: Challenge = { job: "J-1", missing: "A todo longer than the limit", why: "The outcome sets a length limit." };
  const second = await recordReview(s, { jobs: [J1_FIXED, J2], challenges: [other] }, LATER);
  assert.ok(second.ok);
  assert.deepEqual(second.resolved, first.opened);
  assert.equal(second.opened.length, 1);
  assert.deepEqual((await openChallenges(s, "J-1")).map((n) => n.id), second.opened);
  assert.deepEqual(await frontierJobs(s, REQ, LATER), []);
});

test("a review resolves only its own jobs' criteria challenges, never another kind of challenge", async () => {
  const s = await product();
  const first = await recordReview(s, { jobs: [J1, J2], challenges: [EMPTY] }, NOW);
  assert.ok(first.ok);
  await s.addNode({ id: "split-1", graph: "exploration", kind: "finding", title: "Split J-1", payload: { request: "split", jobId: "J-1" } });
  await s.addEdge({ src: "split-1", dst: "J-1", kind: "challenges" });

  const onlyJ2 = await recordReview(s, { jobs: [{ ...J2, criteria: ["changed"] }], challenges: [] }, LATER);
  assert.ok(onlyJ2.ok);
  assert.deepEqual(onlyJ2.resolved, [], "J-1 was not reviewed");

  const fixed = await recordReview(s, { jobs: [J1_FIXED], challenges: [] }, LATER);
  assert.ok(fixed.ok);
  assert.deepEqual(fixed.resolved, first.opened);
  assert.equal((await s.getNode("split-1"))?.status, "open", "a split request is not a criteria challenge");
  assert.deepEqual(await frontierJobs(s, REQ, LATER), []);
});

test("a review naming a job the product does not have, or a challenge on a job it did not read, is refused and writes nothing", async () => {
  const s = await product();
  const before = (await s.listNodes({})).length;
  const ghost = await recordReview(s, { jobs: [J1, { id: "J-9", title: "ghost", criteria: ["x"] }], challenges: [] }, NOW);
  assert.equal(ghost.ok, false);
  if (!ghost.ok) assert.equal(ghost.reason, CHALLENGE_REFUSALS.unknownJob);
  const unread = await recordReview(s, { jobs: [J2], challenges: [EMPTY] }, NOW);
  assert.equal(unread.ok, false);
  if (!unread.ok) assert.equal(unread.reason, CHALLENGE_REFUSALS.unknownJob);

  await s.addNode({ id: "not-a-job", graph: "exploration", kind: "intent", title: "an intent" });
  const notJob = await recordReview(s, { jobs: [{ id: "not-a-job", title: "x", criteria: ["x"] }], challenges: [] }, NOW);
  assert.equal(notJob.ok, false);
  assert.equal((await s.listNodes({})).length, before + 1, "only the intent this test added");
  assert.deepEqual(await s.listEdges({ kind: "challenges" }), []);
});

test("only the owner can dismiss a challenge, and only with a reason; a dismissal is a record", async () => {
  const s = await product();
  const r = await recordReview(s, { jobs: [J1, J2], challenges: [EMPTY] }, NOW);
  assert.ok(r.ok);
  const id = r.opened[0]!;

  const byAgent = await dismissChallenge(s, id, { by: "factory-product-owner", reason: "not needed", at: LATER }, { owner: OWNER });
  assert.equal(byAgent.ok, false);
  if (!byAgent.ok) assert.equal(byAgent.reason, CHALLENGE_REFUSALS.notOwner);
  const noOwner = await dismissChallenge(s, id, { by: "", reason: "not needed", at: LATER }, { owner: "" });
  assert.equal(noOwner.ok, false);
  if (!noOwner.ok) assert.equal(noOwner.reason, CHALLENGE_REFUSALS.notOwner);
  for (const reason of ["", "   "]) {
    const noReason = await dismissChallenge(s, id, { by: OWNER, reason, at: LATER }, { owner: OWNER });
    assert.equal(noReason.ok, false);
    if (!noReason.ok) assert.equal(noReason.reason, CHALLENGE_REFUSALS.noReason);
  }
  assert.equal((await s.getNode(id))?.status, "open", "a refused dismissal changes nothing");
  assert.deepEqual(await s.listEdges({ kind: "supersedes" }), []);
  assert.deepEqual(await frontierJobs(s, REQ, LATER), []);

  const ok = await dismissChallenge(s, id, { by: OWNER, reason: "Empty todos are allowed in version 1.", at: LATER }, { owner: OWNER });
  assert.deepEqual(ok, { ok: true });
  assert.notEqual((await s.getNode(id))?.status, "open");
  assert.deepEqual(await frontierJobs(s, REQ, LATER), ["J-1"]);
  const by = await s.listEdges({ kind: "supersedes", dst: id });
  assert.equal(by.length, 1);
  const dismissal = await s.getNode(by[0]!.src);
  assert.equal(dismissal?.payload?.["by"], OWNER);
  assert.equal(dismissal?.payload?.["reason"], "Empty todos are allowed in version 1.");

  const twice = await dismissChallenge(s, id, { by: OWNER, reason: "again", at: LATER }, { owner: OWNER });
  assert.equal(twice.ok, false);
  if (!twice.ok) assert.equal(twice.reason, CHALLENGE_REFUSALS.notOpen);
});

test("the owner's login is matched without regard to case, as GitHub matches it", async () => {
  const s = await product();
  const r = await recordReview(s, { jobs: [J1], challenges: [EMPTY] }, NOW);
  assert.ok(r.ok);
  assert.deepEqual(await dismissChallenge(s, r.opened[0]!, { by: "TJGionet", reason: "fine", at: LATER }, { owner: OWNER }), { ok: true });
});

test("only an open challenge on a job can be dismissed", async () => {
  const s = await product();
  for (const id of ["J-1", "missing-node"]) {
    const r = await dismissChallenge(s, id, { by: OWNER, reason: "x", at: LATER }, { owner: OWNER });
    assert.equal(r.ok, false, id);
    if (!r.ok) assert.equal(r.reason, CHALLENGE_REFUSALS.notAChallenge, id);
  }
  await s.addNode({ id: "loose", graph: "exploration", kind: "finding", title: "challenges nothing" });
  const loose = await dismissChallenge(s, "loose", { by: OWNER, reason: "x", at: LATER }, { owner: OWNER });
  assert.equal(loose.ok, false);
  if (!loose.ok) assert.equal(loose.reason, CHALLENGE_REFUSALS.notAChallenge);
});
