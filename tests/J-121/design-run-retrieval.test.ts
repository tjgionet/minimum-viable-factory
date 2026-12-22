// J-121 (ADR-0038): the design reviewer's run by retrieval, and what reaches the gate and the records.
//   src/reviewer/design-review-run.ts designReviewForOutcome({ …, readArchive(runLink), model, … })
//   - Each proving run's archive is read once, before any model call; a refused read is screenshots_refused, with no
//     model call. Each target job's index is screenshotIndex(archive, [job, ...its requires]); a job with no screenshot
//     of its own is skipped (no_screenshots).
//   - The brief's must-know facts are the owner's dismissals of the product's design findings
//     (src/store/design-findings.ts designDismissals(store) -> [{ job, what, reason }], oldest first).
//   - Each review is reviewDesignByRetrieval; view unpacks only the names asked for, from that run's archive.
//   - The patch's reviews carry viewed and used; decodeDesignPatch accepts them (lists of distinct names) and still
//     refuses anything else; the gate records them on the review (recordDesignReview's viewed and used).
// No network calls. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { DESIGN_RUN_REFUSALS, designReviewForOutcome } from "../../src/reviewer/design-review-run.ts";
import { decodeDesignPatch, encodeDesignPatch } from "../../src/reviewer/design-patch.ts";
import { CITED_FINDINGS_TOOL, VIEW_SCREENSHOTS_TOOL } from "../../src/reviewer/design-review.ts";
import { SCREENSHOT_REFUSALS } from "../../src/reviewer/screenshots.ts";
import { DESIGN_REVIEW_RECORD, designDismissals, dismissDesignFinding, recordDesignReview } from "../../src/store/design-findings.ts";
import { parseProductJobs, productStore } from "../../src/build-job/product-jobs.ts";
import type { ModelRequest, ModelResponse, RunCaps } from "../../src/run/run.ts";
import { FACTORY, GRAPH, OUTCOME, OUTCOME_FILE, PRD, PRD_PATH, PRODUCT } from "../J-103/tictactoe.ts";
import { png, zip } from "../J-109/fixture.ts";

const NOW = new Date("2026-12-22T21:00:00Z");
const CAPS: RunCaps = { calls: 20, tokens: 1_000_000, costUsd: 1, deadline: new Date(NOW.getTime() + 60_000) };
const RUN = "https://github.com/tjgionet/tictactoe/actions/runs/51083860670/job/157735745412";
const line = (o: unknown) => JSON.stringify(o) + "\n";
const J2 = "test-results/J-2-board-J-2-grid-phone/test-finished-1.png";
const J4 = "test-results/J-4-bot-J-4-move-phone/test-finished-1.png";
const J5 = "test-results/J-5-result-J-5-win-phone/test-finished-1.png";
const ARCHIVE = zip([{ name: J2, bytes: png(2, 2, [1, 1, 1]) }, { name: J4, bytes: png(2, 2, [4, 4, 4]) }, { name: J5, bytes: png(2, 2, [5, 5, 5]) }]);

function records(jobs: string[], extra = "") {
  const files: Record<string, string> = { "state/nodes.jsonl": extra, "state/edges.jsonl": "", "state/evidence.jsonl": "" };
  for (const j of jobs) {
    const t = `tests/${j}/a.spec.ts`;
    files["state/nodes.jsonl"] += line({ op: "node", node: { id: t, graph: "exploration", kind: "test", title: t, status: "open" } });
    files["state/edges.jsonl"] += line({ op: "edge", edge: { src: t, dst: j, kind: "proves" } });
    for (const checkType of ["integration", "type_check"]) {
      files["state/evidence.jsonl"] += line({ op: "evidence", evidence: { testNode: t, checkType, runAt: "2026-12-22T04:22:45.000Z", passed: true, commit: "c".repeat(40), runLink: RUN } });
    }
  }
  return files;
}

/** A model that views the first index line of its prompt's job, then records one finding citing it. */
function world(o: { files?: Record<string, string>; archive?: () => Promise<any> } = {}) {
  const requests: ModelRequest[] = [];
  const reads: string[] = [];
  const files = o.files ?? records(["J-2", "J-4", "J-5"]);
  const run = () => designReviewForOutcome({
    outcomeFile: OUTCOME_FILE, readOutcome: () => OUTCOME, factoryRepository: FACTORY,
    readFile: async (repository, path) => (repository === PRODUCT ? { "graph.md": GRAPH, [PRD_PATH]: PRD }[path] : undefined),
    readRecords: async () => (f) => files[`state/${f}`],
    readArchive: async (runLink) => { reads.push(runLink); return o.archive ? o.archive() : { ok: true, archive: ARCHIVE }; },
    model: async (r): Promise<ModelResponse> => {
      requests.push(structuredClone(r));
      const own = [J2, J4, J5].find((n) => r.prompt.includes(`${n} (job ${r.intentId.split(":").pop()}`))!;
      const calls = (r.turns ?? []).length === 0
        ? [{ id: "v", name: VIEW_SCREENSHOTS_TOOL.name, input: { names: [own] } }]
        : [{ id: "f", name: CITED_FINDINGS_TOOL.name, input: { findings: [{ what: "Words a child cannot read", why: "Pre-readers", screenshots: [own] }] } }];
      return { output: "", calls, tokens: 100, costUsd: 0.01 };
    },
    caps: CAPS, now: () => NOW,
  });
  return { run, requests, reads };
}

test("each job is reviewed by retrieval from one archive read; the patch carries what was viewed and used", async () => {
  const w = world();
  const r = await w.run();
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepEqual(w.reads, [RUN], "the run's archive is read once");
  assert.deepEqual(r.patch.reviews, [
    { job: "J-2", runLink: RUN, findings: [{ what: "Words a child cannot read", why: "Pre-readers" }], viewed: [J2], used: [J2] },
    { job: "J-4", runLink: RUN, findings: [{ what: "Words a child cannot read", why: "Pre-readers" }], viewed: [J4], used: [J4] },
    { job: "J-5", runLink: RUN, findings: [{ what: "Words a child cannot read", why: "Pre-readers" }], viewed: [J5], used: [J5] },
  ]);
  assert.equal(w.requests.length, 6, "two turns per job");
  assert.ok(w.requests.every((q) => q.images === undefined));
  const j5 = w.requests.find((q) => q.intentId.endsWith(":J-5"))!;
  assert.ok(j5.prompt.includes(J4) && j5.prompt.includes(J5), "J-5's index has its own and J-4's (it requires J-4)");
  assert.ok(!j5.prompt.includes(J2), "J-5 does not require J-2 directly");
  assert.deepEqual(decodeDesignPatch(encodeDesignPatch(r.patch)), r.patch);
});

test("a refused archive read ends the run before any model call; a job with no screenshot of its own is skipped", async () => {
  const w = world({ archive: async () => ({ ok: false, reason: SCREENSHOT_REFUSALS.artifactExpired, detail: "gone" }) });
  const r = await w.run();
  assert.equal(!r.ok && r.reason, DESIGN_RUN_REFUSALS.screenshotsRefused);
  assert.equal(w.requests.length, 0);

  const s = world({ files: records(["J-1", "J-2"]) });
  const r2 = await s.run();
  assert.ok(r2.ok, JSON.stringify(r2));
  assert.deepEqual(r2.skipped, [{ job: "J-1", reason: "no_screenshots" }]);
  assert.deepEqual(r2.patch.reviews.map((x) => x.job), ["J-2"]);
});

test("the owner's dismissal reasons reach the brief as must-know facts", async () => {
  const store = await productStore(parseProductJobs(GRAPH, (p) => (p === PRD_PATH ? PRD : undefined)));
  const [id] = await recordDesignReview(store, { job: "J-5", runLink: RUN, findings: [{ what: "The O is pale grey", why: "Hard to see" }], at: NOW });
  const d = await dismissDesignFinding(store, id!, { by: "tjgionet", reason: "Stale: v3 made the marks black", at: NOW }, { owner: "tjgionet" });
  assert.ok(d.ok);
  assert.deepEqual(await designDismissals(store), [{ job: "J-5", what: "The O is pale grey", reason: "Stale: v3 made the marks black" }]);

  // Only the review, the finding and its dismissal: jobs come from graph.md, never from records.
  const nodes = (await store.listNodes({ graph: "exploration" })).map((n) => line({ op: "node", node: n })).join("");
  const edges = (await store.listEdges({ kind: "supersedes" })).map((e) => line({ op: "edge", edge: e })).join("");
  const files = records(["J-2"], nodes);
  files["state/edges.jsonl"] += edges;
  const w = world({ files });
  const r = await w.run();
  assert.ok(r.ok, JSON.stringify(r));
  assert.ok(w.requests[0]!.prompt.includes("Stale: v3 made the marks black"));
  assert.ok(w.requests[0]!.prompt.includes("The O is pale grey"));
});

test("the records keep what a review viewed and used; the patch refuses malformed lists", async () => {
  const store = await productStore(parseProductJobs(GRAPH, (p) => (p === PRD_PATH ? PRD : undefined)));
  await recordDesignReview(store, { job: "J-5", runLink: RUN, findings: [], at: NOW, viewed: [J4, J5], used: [J5] });
  const review = (await store.listNodes({ kind: DESIGN_REVIEW_RECORD }))[0]!;
  assert.deepEqual([review.payload?.["viewed"], review.payload?.["used"]], [[J4, J5], [J5]]);

  const base = { repository: PRODUCT, outcome: OUTCOME_FILE, reviews: [{ job: "J-5", runLink: RUN, findings: [] as { what: string; why: string }[] }] };
  assert.deepEqual(decodeDesignPatch(encodeDesignPatch(base)), base, "viewed and used stay optional");
  for (const bad of [{ viewed: [1] }, { used: [J5, J5] }, { viewed: "x" }, { other: [] }]) {
    const patch = { ...base, reviews: [{ ...base.reviews[0]!, ...bad }] };
    assert.throws(() => decodeDesignPatch(encodeDesignPatch(patch as any)), JSON.stringify(bad));
  }
});
