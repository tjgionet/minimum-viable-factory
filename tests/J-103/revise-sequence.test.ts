// J-103 with J-104: a job with an open challenge is not dispatched until the product owner resolves it (PRD-001).
// The whole sequence, on tjgionet/tictactoe as the factory left it (J-1 proven; J-2 to J-6 each challenged):
//   1. the product owner's revise run revises J-2's criteria to close its challenge (one model call, faked);
//   2. the patch crosses to the gate as one line; the gate applies it as a pull request and merges it;
//   3. the owner runs the reviewer again on main's new criteria, and the gate records that review: recordReview
//      resolves J-2's challenge, which was raised against criteria that are no longer J-2's, and keeps the others;
//   4. the frontier, computed by the coordinator's code from graph.md, the new PRD and the records, offers J-2.
// If the re-review still finds a gap in J-2, it is recorded as a new challenge and J-2 stays off the frontier.
// No network calls: GitHub is faked (tests/J-106/records-fake.ts); the key is generated at run time.
// Locked once merged: an implementation pull request may not change it (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { reviseForOutcome } from "../../src/product-owner/revise-run.ts";
import { decodeRevisionPatch, encodeRevisionPatch } from "../../src/product-owner/revise.ts";
import { revisionBranch, revisionWriter } from "../../src/gate/revision-writer.ts";
import { challengeRecords } from "../../src/gate/challenge-records.ts";
import { nextProductJob, parseProductJobs, productStore, PRODUCT_CHECKS } from "../../src/build-job/product-jobs.ts";
import { frontierJobs } from "../../src/coordinator/frontier.ts";
import { prdJobs } from "../../src/reviewer/reviewer.ts";
import type { Challenge } from "../../src/reviewer/reviewer.ts";
import { appOptions, BOT, github, HEAD, reader, T0, TEST_CHECK } from "../J-106/records-fake.ts";
import { CHALLENGES, FACTORY, GRAPH, OUTCOME, OUTCOME_FILE, PRD, PRD_PATH, PRODUCT, RECORDS } from "./tictactoe.ts";

const J2_NEW = "The child's X and the bot's O differ in both shape and colour, so a child can tell them apart at a glance";
const J2_CRITERIA = [...prdJobs(PRD).find((j) => j.id === "J-2")!.criteria, J2_NEW];
const CAPS = { calls: 1, tokens: 100_000, costUsd: 1, deadline: new Date(T0.getTime() + 60_000) };

/** The challenges the reviewer raised on J-3 to J-6, as it would raise them again on unchanged criteria. */
function stillMissing(): Challenge[] {
  return RECORDS["state/nodes.jsonl"]!.split("\n").filter(Boolean).map((l) => JSON.parse(l).node)
    .filter((n) => n.kind === "finding" && n.payload.jobId !== "J-2")
    .map((n) => ({ job: n.payload.jobId, missing: n.payload.missing, why: n.payload.why }));
}

async function sequence(reReview: (jobs: { id: string; title: string; criteria: string[] }[]) => Challenge[]) {
  const g = github({ main: { "graph.md": GRAPH, [PRD_PATH]: PRD } });
  g.commitRecords(RECORDS, "the records as the factory left them");
  const jobsOf = () => parseProductJobs(g.world.main["graph.md"]!, (p) => g.world.main[p]);
  const frontier = async () => frontierJobs(await productStore(jobsOf(), reader(g.recordsFiles())), PRODUCT_CHECKS, T0);

  // Before: J-1 is proven, J-2 is challenged, and nothing is on the frontier.
  assert.deepEqual(await frontier(), []);
  assert.equal(await nextProductJob(jobsOf(), T0, reader(g.recordsFiles())), undefined);

  // 1. The revise run reads main and the records with no credential, and asks the model once.
  let calls = 0;
  const revised = await reviseForOutcome({
    outcomeFile: OUTCOME_FILE, readOutcome: () => OUTCOME, factoryRepository: FACTORY,
    readFile: async (repository, path) => (repository === PRODUCT ? g.world.main[path] : undefined),
    readRecords: async () => reader(g.recordsFiles()),
    model: async () => { calls++; return { output: JSON.stringify({ jobs: [{ id: "J-2", criteria: J2_CRITERIA }] }), tokens: 1000, costUsd: 0.01 }; },
    caps: CAPS, now: () => T0,
  });
  assert.ok(revised.ok, JSON.stringify(revised));
  assert.equal(calls, 1);

  // 2. The gate reads the patch back strictly, applies it, and merges it once the product's test check passed.
  const patch = decodeRevisionPatch(encodeRevisionPatch(revised.patch));
  const merges: unknown[] = [];
  const fetch = async (url: string, init: any = {}) => {
    const res = await g.fetch(url, init);
    if ((init.method ?? "GET") === "PUT" && new URL(url).pathname.endsWith("/pulls/9/merge") && res.status === 404) {
      merges.push(JSON.parse(init.body));
      g.world.main[PRD_PATH] = patch.content; // GitHub merges the pull request into main
      return new Response(JSON.stringify({ sha: "e".repeat(40) }), { status: 200 });
    }
    return res;
  };
  const writer = revisionWriter({ ...appOptions(g), fetch: fetch as any });
  const pr = await writer.apply(patch);
  g.world.pulls["9"] = {
    number: 9, state: "open", merged: false, merge_commit_sha: null, merged_by: null, user: { login: BOT }, base: { ref: "main" },
    head: { ref: revisionBranch(patch), sha: HEAD, repo: { full_name: PRODUCT } }, files: [{ filename: PRD_PATH, status: "modified" }],
  };
  g.world.headFiles = { "graph.md": GRAPH, [PRD_PATH]: patch.content };
  g.world.checks[HEAD] = [TEST_CHECK()];
  assert.equal((await writer.merge(pr, patch)).status, "merged");
  assert.equal(merges.length, 1);
  assert.equal(g.world.main["graph.md"], GRAPH, "graph.md does not change");
  assert.deepEqual(prdJobs(g.world.main[PRD_PATH]!).find((j) => j.id === "J-2")!.criteria, J2_CRITERIA);

  // Merged is not enough: the challenge was raised by the reviewer and stays open until the reviewer reads again.
  assert.deepEqual(await frontier(), []);

  // 3. The reviewer reads main's criteria again, and the gate records the review. J-1 has evidence, so the reviewer
  // does not read it again (ADR-0025).
  const jobs = prdJobs(g.world.main[PRD_PATH]!).filter((j) => j.id !== "J-1");
  const recorded = await challengeRecords(appOptions(g)).recordChallenges({
    repository: PRODUCT, outcome: OUTCOME_FILE, prd: PRD_PATH, jobs, challenges: reReview(jobs),
  });
  assert.ok(recorded.ok, JSON.stringify(recorded));
  return { recorded, frontier, next: async () => (await nextProductJob(jobsOf(), T0, reader(g.recordsFiles())))?.job.id };
}

test("once its revision merges and the reviewer reads it, J-2's challenge resolves and J-2 is on the frontier", async () => {
  const s = await sequence(() => stillMissing());
  assert.ok(s.recorded.ok);
  assert.deepEqual(s.recorded.resolved, [...CHALLENGES["J-2"]]);
  assert.deepEqual(s.recorded.opened, [], "the unchanged jobs' challenges stay open, and are not raised twice");
  assert.deepEqual(await s.frontier(), ["J-2"]);
  assert.equal(await s.next(), "J-2");
});

test("if the re-review still finds a gap in J-2, it is recorded and J-2 stays off the frontier", async () => {
  const s = await sequence(() => [...stillMissing(), { job: "J-2", missing: "Marks are announced to a screen reader", why: "Early readers" }]);
  assert.ok(s.recorded.ok);
  assert.deepEqual(s.recorded.resolved, [...CHALLENGES["J-2"]]);
  assert.equal(s.recorded.opened.length, 1);
  assert.deepEqual(await s.frontier(), []);
  assert.equal(await s.next(), undefined);
});
