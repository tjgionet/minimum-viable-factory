// J-185 (ADR-0050 point 4; kit 0.21.0): a challenge is to a criterion.
//   src/store/challenges.ts
//     challengeTargets(store, job, place?) -> the criterion at that place in the job's list (from 1); each criterion the
//       job pursues if none is named or there is none there; the job itself only if it has none in the store.
//     addChallenge(store, finding, job, place?): a "challenges" edge from the finding to each target.
//     challengesRaisedOn(store, job) -> the open ones raised while reading the job (payload.jobId), or to the job itself.
//     isChallenged(store, job) -> whether one of those, or one on a criterion the job pursues, is open.
//   src/reviewer/reviewer.ts  a challenge may have `criterion`, its place in the job's list, a whole number from 1.
//   src/build-job/product-store.ts  records of a challenge to a criterion a revision has since removed still load.
// No network calls: GitHub is faked (tests/J-106/records-fake.ts). Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { frontierJobs } from "../../src/coordinator/frontier.ts";
import { productStore, type ProductJob } from "../../src/build-job/product-jobs.ts";
import { recordEarlyPass } from "../../src/gate/early-pass.ts";
import { provenJobIds } from "../../src/proof/proven.ts";
import { dismissChallenge, recordReview } from "../../src/reviewer/challenges.ts";
import { checkReview } from "../../src/reviewer/reviewer.ts";
import { decodeReviewPatch, encodeReviewPatch } from "../../src/reviewer/review-patch.ts";
import { challengesRaisedOn, isChallenged } from "../../src/store/challenges.ts";
import type { CheckType, GraphStore } from "../../src/store/graph-store.ts";

const CHECKS: CheckType[] = ["integration"];
const NOW = new Date("2026-12-26T18:00:00Z");
const text = (c: string) => `text of ${c}`;
const job = (id: string, pursues: string[]): ProductJob => ({ id, title: id, requires: [], anchors: ["src/"], criteria: pursues.map(text), pursues });
const [C1, C2, C3] = ["PRD-001-C1", "PRD-001-C2", "PRD-001-C3"] as [string, string, string];
const criteria = [C1, C2, C3].map((id) => ({ id, text: text(id), prd: "PRD-001" }));
// J-2 shares C2 with J-1; J-3 has a criterion of its own.
const JOBS = [job("J-1", [C1, C2]), job("J-2", [C2]), job("J-3", [C3])];
const product = () => productStore(JOBS, undefined, { criteria });
const reviewed = (j: ProductJob) => ({ id: j.id, title: j.title, criteria: j.criteria });
const targets = async (s: GraphStore, id: string) => (await s.listEdges({ kind: "challenges", src: id })).map((e) => e.dst).sort();
const review = async (s: GraphStore, c: { missing: string; criterion?: number }) => {
  const r = await recordReview(s, { jobs: [reviewed(JOBS[0]!)], challenges: [{ job: "J-1", why: "w", ...c }] }, NOW);
  assert.ok(r.ok, JSON.stringify(r));
  return r.opened[0]!;
};

test("a challenge is to the criterion it names, holds every job that pursues it, and is dismissed as before", async () => {
  const s = await product();
  const id = await review(s, { missing: "m", criterion: 2 });
  assert.deepEqual(await targets(s, id), [C2]);
  assert.deepEqual(await frontierJobs(s, CHECKS, NOW), ["J-3"], "J-1 and J-2 pursue it");
  assert.deepEqual([(await challengesRaisedOn(s, "J-1")).length, (await challengesRaisedOn(s, "J-2")).length], [1, 0], "a review of J-2 cannot close what was raised on J-1");
  assert.equal(await isChallenged(s, "J-2"), true);
  const d = await dismissChallenge(s, id, { by: "owner", reason: "covered", at: NOW }, { owner: "owner" });
  assert.ok(d.ok);
  assert.deepEqual(await frontierJobs(s, CHECKS, NOW), ["J-1", "J-2", "J-3"]);
});

test("one that names no criterion of the job, and tests that pass before their code, are to each of its criteria", async () => {
  for (const criterion of [undefined, 3]) {
    const s = await product();
    assert.deepEqual(await targets(s, await review(s, { missing: "m", ...(criterion ? { criterion } : {}) })), [C1, C2], String(criterion));
  }
  const s = await product();
  const early = { job: "J-1", commit: "a".repeat(40), runLink: "l", files: ["tests/J-1/a.test.ts"], at: NOW };
  const id = await recordEarlyPass(s, early);
  assert.deepEqual(await targets(s, id), [C1, C2]);
  assert.equal(await recordEarlyPass(s, early), id, "one open challenge per job");
});

test("a proven job is no longer proven while a criterion it pursues is challenged", async () => {
  const s = await product();
  await s.addNode({ id: "tests/J-2/a.test.ts", graph: "exploration", kind: "test", title: "t" });
  await s.addEdge({ src: "tests/J-2/a.test.ts", dst: "J-2", kind: "proves" });
  await s.recordEvidence({ testNode: "tests/J-2/a.test.ts", checkType: "integration", passed: true, runAt: NOW });
  assert.deepEqual(await provenJobIds(s, CHECKS, NOW), ["J-2"]);
  await review(s, { missing: "m", criterion: 2 });
  assert.deepEqual(await provenJobIds(s, CHECKS, NOW), []);
});

test("challenges already in the records still hold: one on a job, and one on a criterion since removed", async () => {
  const line = (o: unknown) => JSON.stringify(o) + "\n";
  const records = (dst: string) => (f: string) => ({
    "nodes.jsonl": line({ op: "node", node: { id: "f-1", graph: "exploration", kind: "finding", title: "t", status: "open", payload: { challenge: "criteria", jobId: "J-1", missing: "m", why: "w", criteria: ["old"], at: NOW.toISOString() } } }),
    "edges.jsonl": line({ op: "edge", edge: { src: "f-1", dst, kind: "challenges" } }),
  } as Record<string, string>)[f];
  for (const dst of ["J-1", "PRD-001-C9", "J-1#4"]) {
    const s = await productStore(JOBS, records(dst), { criteria });
    assert.deepEqual(await frontierJobs(s, CHECKS, NOW), ["J-2", "J-3"], dst);
    const r = await recordReview(s, { jobs: [reviewed(JOBS[0]!)], challenges: [] }, NOW);
    assert.deepEqual(r.ok && r.resolved, ["f-1"], `${dst}: the next review of the changed criteria closes it`);
  }
  await assert.rejects(productStore(JOBS, records("J-9"), { criteria }), "a job the graph does not have is still refused");
});

test("the reviewer's answer and the review handed to the gate may name the criterion, by its place", () => {
  const answer = (c: object) => checkReview(JSON.stringify({ challenges: [{ job: "J-1", missing: "m", why: "w", ...c }] }), ["J-1"]);
  assert.deepEqual(answer({ criterion: 2 }), { ok: true, challenges: [{ job: "J-1", missing: "m", why: "w", criterion: 2 }] });
  assert.ok(answer({}).ok);
  for (const criterion of [0, -1, 1.5, "2", null, C1]) assert.equal(answer({ criterion }).ok, false, String(criterion));
  const patch = { repository: "o/p", outcome: "outcomes/v1.md", prd: "prd/PRD-001-v1.md", jobs: [reviewed(JOBS[0]!)], challenges: [{ job: "J-1", missing: "m", why: "w", criterion: 2 }] };
  assert.deepEqual(decodeReviewPatch(encodeReviewPatch(patch)), patch);
  assert.throws(() => decodeReviewPatch(encodeReviewPatch({ ...patch, challenges: [{ ...patch.challenges[0]!, criterion: "2" as any }] })));
});
