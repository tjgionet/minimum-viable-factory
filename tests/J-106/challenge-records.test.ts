// J-106 with J-103: the reviewer's challenges are recorded in the product's records by the gate, and only the owner
// dismisses one (PRD-001 J-103, J-104; ADR-0004 point 3, ADR-0022 point 3, ADR-0023 point 5).
//   - The review job is a model job and writes nothing: it hands on what it reviewed and its checked challenges as a
//     review patch, one base64 line, which the gate decodes strictly: anything but exactly a review is refused.
//   - The gate checks it again before it records anything: the product is one its app may write (never this factory),
//     every reviewed job is in the product's graph.md once, and the criteria reviewed are exactly the job's criteria on
//     main now (otherwise the review is stale), and every challenge passes the reviewer's own strict check.
//   - It records through recordReview, as one append to the product's records: each challenge an open finding that
//     challenges its job. The frontier then skips that job (and the jobs that require it). Recording the same review
//     again opens nothing new.
//   - A dismissal closes one open challenge, only when the one dismissing is this factory repository's owner and gives
//     a reason; then the frontier offers the job again. Anyone else, no reason, or an ID that is not an open
//     challenge, is refused and writes nothing.
// No network calls: GitHub is faked (tests/J-106/records-fake.ts). Locked once merged (ADR-0005).
//
// The implementation exports:
//   src/reviewer/review-patch.ts   encodeReviewPatch(patch) -> string, decodeReviewPatch(text) -> ReviewPatch (throws)
//                                  ReviewPatch { repository, outcome, prd, jobs: { id, title, criteria }[], challenges: { job, missing, why }[] }
//   src/gate/challenge-records.ts  challengeRecords(gateAppOptions) -> {
//                                    recordChallenges(patch) -> { ok: true, opened, resolved, commit? } | { ok: false, reason, detail }
//                                    dismiss({ repository, challenge, by, reason }) -> { ok: true, commit? } | { ok: false, reason, detail }
//                                  }, CHALLENGE_RECORD_REFUSALS
import { test } from "node:test";
import assert from "node:assert/strict";
import { challengeRecords, CHALLENGE_RECORD_REFUSALS } from "../../src/gate/challenge-records.ts";
import { RECORDS_REFUSALS } from "../../src/gate/product-records.ts";
import { CHALLENGE_REFUSALS } from "../../src/reviewer/challenges.ts";
import { decodeReviewPatch, encodeReviewPatch, type ReviewPatch } from "../../src/reviewer/review-patch.ts";
import { nextProductJob, parseProductJobs, productStore } from "../../src/build-job/product-jobs.ts";
import { appOptions, BRANCH, FACTORY, github, GRAPH, line, PRD, PRD_PATH, PRODUCT, reader, T0, writes } from "./records-fake.ts";

const JOBS = parseProductJobs(GRAPH, (p) => (p === PRD_PATH ? PRD : undefined));
// J-1's tests are on main, so the reviewer does not read it (ADR-0025).
const reviewed = JOBS.filter((j) => j.id !== "J-1").map((j) => ({ id: j.id, title: j.title, criteria: [...j.criteria] }));
const REVIEW: ReviewPatch = {
  repository: PRODUCT, outcome: "outcomes/tic-tac-toe.md", prd: PRD_PATH, jobs: reviewed,
  challenges: [{ job: "J-2", missing: "What happens when a cell is tapped twice", why: "A child taps again and again" }],
};
const J1_PROVEN = {
  "state/nodes.jsonl": line({ op: "node", node: { id: "tests/J-1/a.test.ts", graph: "exploration", kind: "test", title: "a", status: "open" } }),
  "state/edges.jsonl": line({ op: "edge", edge: { src: "tests/J-1/a.test.ts", dst: "J-1", kind: "proves" } }),
  "state/evidence.jsonl": line({ op: "evidence", evidence: { testNode: "tests/J-1/a.test.ts", checkType: "integration", runAt: "2026-12-19T16:07:32.000Z", passed: true, commit: "c".repeat(40), runLink: "https://example.invalid/r" } }) +
    // The type check, required beside the tests (ADR-0027, J-108).
    line({ op: "evidence", evidence: { testNode: "tests/J-1/a.test.ts", checkType: "type_check", runAt: "2026-12-19T16:07:32.000Z", passed: true, commit: "c".repeat(40), runLink: "https://example.invalid/t" } }),
};
const OWNER = FACTORY.split("/")[0]!;
const gate = (g: ReturnType<typeof github>) => challengeRecords(appOptions(g));
const next = async (g: ReturnType<typeof github>) => (await nextProductJob(JOBS, T0, reader(g.recordsFiles())))?.job.id;

test("a review patch round-trips, and anything but exactly a review is refused", () => {
  assert.deepEqual(decodeReviewPatch(encodeReviewPatch(REVIEW)), REVIEW);
  const enc = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64");
  const bad = [
    "not base64!",
    `${encodeReviewPatch(REVIEW)}\nsecond line`,
    Buffer.from("{not json").toString("base64"),
    enc({ ...REVIEW, extra: 1 }),
    enc({ ...REVIEW, repository: "" }),
    enc({ ...REVIEW, jobs: [] }),
    enc({ ...REVIEW, jobs: [{ id: "J-1", title: "t", criteria: [1] }] }),
    enc({ ...REVIEW, jobs: [{ id: "J-1", title: "t" }] }),
    enc({ ...REVIEW, challenges: [{ job: "J-2", missing: "m" }] }),
    enc({ ...REVIEW, challenges: [{ job: "J-2", missing: "m", why: "w", status: "dismissed" }] }),
    enc({ ...REVIEW, challenges: "none" }),
    enc([REVIEW]),
  ];
  for (const text of bad) assert.throws(() => decodeReviewPatch(text), Error, text.slice(0, 40));
});

test("the gate records the reviewer's challenges in the product's records, and the frontier skips the challenged job", async () => {
  const g = github();
  g.commitRecords(J1_PROVEN);
  assert.equal(await next(g), "J-2");
  const r = await gate(g).recordChallenges(REVIEW);
  assert.ok(r.ok, JSON.stringify(r));
  assert.equal(r.opened.length, 1);
  assert.deepEqual(r.resolved, []);
  assert.equal(r.commit, g.world.refs[BRANCH]);

  const store = await productStore(JOBS, reader(g.recordsFiles()));
  const finding = await store.getNode(r.opened[0]!);
  assert.equal(finding?.kind, "finding");
  assert.equal(finding?.status, "open");
  assert.equal(finding?.payload?.["missing"], "What happens when a cell is tapped twice");
  assert.deepEqual(await store.listEdges({ kind: "challenges", src: r.opened[0]! }), [{ src: r.opened[0]!, dst: "J-2#1", kind: "challenges" }], "to the criterion (J-185)");
  assert.equal(await next(g), undefined, "J-2 is challenged, and J-3 requires it");

  // The same review again opens nothing new and commits nothing.
  const before = g.world.refs[BRANCH];
  const again = await gate(g).recordChallenges(REVIEW);
  assert.ok(again.ok);
  assert.deepEqual(again.opened, []);
  assert.equal(g.world.refs[BRANCH], before);
});

test("a review with no challenges records nothing and holds no job", async () => {
  const g = github();
  g.commitRecords(J1_PROVEN);
  const r = await gate(g).recordChallenges({ ...REVIEW, challenges: [] });
  assert.ok(r.ok);
  assert.deepEqual(r.opened, []);
  assert.equal(await next(g), "J-2");
});

test("a review the gate cannot check against the product's main is refused, and writes nothing", async () => {
  const cases: [string, ReviewPatch, string, Parameters<typeof github>[0]?][] = [
    ["criteria changed since the review", { ...REVIEW, jobs: reviewed.map((j) => (j.id === "J-2" ? { ...j, criteria: ["Nine cells"] } : j)) }, CHALLENGE_RECORD_REFUSALS.criteriaMoved],
    ["a criterion left out", { ...REVIEW, jobs: reviewed.map((j) => (j.id === "J-3" ? { ...j, criteria: j.criteria.slice(1) } : j)) }, CHALLENGE_RECORD_REFUSALS.criteriaMoved],
    ["a job the graph does not have", { ...REVIEW, jobs: [...reviewed, { id: "J-9", title: "x", criteria: [] }] }, CHALLENGE_RECORD_REFUSALS.unknownJob],
    ["a job twice", { ...REVIEW, jobs: [...reviewed, reviewed[0]!] }, CHALLENGE_RECORD_REFUSALS.badReview],
    ["a challenge on a job not reviewed", { ...REVIEW, jobs: reviewed.filter((j) => j.id !== "J-2") }, CHALLENGE_RECORD_REFUSALS.badReview],
    ["a challenge of two lines", { ...REVIEW, challenges: [{ job: "J-2", missing: "a\nb", why: "w" }] }, CHALLENGE_RECORD_REFUSALS.badReview],
    ["a challenge too long", { ...REVIEW, challenges: [{ job: "J-2", missing: "m".repeat(1001), why: "w" }] }, CHALLENGE_RECORD_REFUSALS.badReview],
    ["this factory repository", { ...REVIEW, repository: FACTORY }, RECORDS_REFUSALS.factoryRepository],
    ["an app installed on all repositories", REVIEW, RECORDS_REFUSALS.allRepositories, { installations: [{ id: 41, selection: "all", repositories: [PRODUCT] }] }],
  ];
  for (const [name, patch, reason, world] of cases) {
    const g = github(world);
    const r = await gate(g).recordChallenges(patch);
    assert.equal(r.ok, false, name);
    assert.equal(!r.ok && r.reason, reason, `${name}: ${JSON.stringify(r)}`);
    assert.deepEqual(writes(g), [], name);
  }
});

test("the owner dismisses a challenge with a reason, and the frontier offers the job again", async () => {
  const g = github();
  g.commitRecords(J1_PROVEN);
  const r = await gate(g).recordChallenges(REVIEW);
  assert.ok(r.ok);
  const id = r.opened[0]!;
  const d = await gate(g).dismiss({ repository: PRODUCT, challenge: id, by: OWNER, reason: "Tapping a filled cell is J-3's" });
  assert.ok(d.ok, JSON.stringify(d));
  assert.equal(d.commit, g.world.refs[BRANCH]);
  const store = await productStore(JOBS, reader(g.recordsFiles()));
  assert.equal((await store.getNode(id))?.status, "superseded");
  const dismissal = (await store.listEdges({ kind: "supersedes", dst: id }))[0]!;
  assert.deepEqual((await store.getNode(dismissal.src))?.payload?.["reason"], "Tapping a filled cell is J-3's");
  assert.equal(await next(g), "J-2");
});

test("only the owner, with a reason, dismisses only an open challenge; every refusal writes nothing", async () => {
  const g = github();
  g.commitRecords(J1_PROVEN);
  const r = await gate(g).recordChallenges(REVIEW);
  assert.ok(r.ok);
  const id = r.opened[0]!;
  const head = g.world.refs[BRANCH];
  const cases: [string, { repository: string; challenge: string; by: string; reason: string }, string][] = [
    ["someone else", { repository: PRODUCT, challenge: id, by: "someone", reason: "r" }, CHALLENGE_REFUSALS.notOwner],
    ["the gate's bot", { repository: PRODUCT, challenge: id, by: "factory-gate-tjgionet[bot]", reason: "r" }, CHALLENGE_REFUSALS.notOwner],
    ["no one", { repository: PRODUCT, challenge: id, by: "", reason: "r" }, CHALLENGE_REFUSALS.notOwner],
    ["no reason", { repository: PRODUCT, challenge: id, by: OWNER, reason: "  " }, CHALLENGE_REFUSALS.noReason],
    ["not a challenge", { repository: PRODUCT, challenge: "00000000-0000-4000-8000-000000000000", by: OWNER, reason: "r" }, CHALLENGE_REFUSALS.notAChallenge],
    ["not an ID", { repository: PRODUCT, challenge: "J-2", by: OWNER, reason: "r" }, CHALLENGE_RECORD_REFUSALS.badRequest],
    ["a reason with control characters", { repository: PRODUCT, challenge: id, by: OWNER, reason: "r\u0000" }, CHALLENGE_RECORD_REFUSALS.badRequest],
    ["a reason too long", { repository: PRODUCT, challenge: id, by: OWNER, reason: "r".repeat(1001) }, CHALLENGE_RECORD_REFUSALS.badRequest],
    ["this factory repository", { repository: FACTORY, challenge: id, by: OWNER, reason: "r" }, RECORDS_REFUSALS.factoryRepository],
  ];
  const before = writes(g).length;
  for (const [name, d, reason] of cases) {
    const res = await gate(g).dismiss(d);
    assert.equal(!res.ok && res.reason, reason, `${name}: ${JSON.stringify(res)}`);
  }
  assert.equal(writes(g).length, before);
  assert.equal(g.world.refs[BRANCH], head);
  assert.equal(await next(g), undefined);

  assert.ok((await gate(g).dismiss({ repository: PRODUCT, challenge: id, by: OWNER, reason: "out of scope" })).ok);
  const twice = await gate(g).dismiss({ repository: PRODUCT, challenge: id, by: OWNER, reason: "again" });
  assert.equal(!twice.ok && twice.reason, CHALLENGE_REFUSALS.notOpen);
});

test("a challenge raised against old criteria resolves when the reviewer reads the new ones", async () => {
  const g = github();
  g.commitRecords(J1_PROVEN);
  const r = await gate(g).recordChallenges(REVIEW);
  assert.ok(r.ok);
  // The product owner changes J-2's criteria on main; the reviewer reads the new ones and raises nothing.
  const newPrd = PRD.replace("- Nine cells are displayed in a 3×3 grid", "- Nine cells are displayed in a 3×3 grid\n- Tapping a filled cell does nothing");
  g.world.main = { ...g.world.main, [PRD_PATH]: newPrd };
  const jobs = parseProductJobs(GRAPH, (p) => (p === PRD_PATH ? newPrd : undefined));
  const again = await gate(g).recordChallenges({ ...REVIEW, jobs: jobs.filter((j) => j.id !== "J-1").map((j) => ({ id: j.id, title: j.title, criteria: j.criteria })), challenges: [] });
  assert.ok(again.ok, JSON.stringify(again));
  assert.deepEqual(again.resolved, [r.opened[0]]);
  assert.equal((await nextProductJob(jobs, T0, reader(g.recordsFiles())))?.job.id, "J-2");
});
