// J-110 (ADR-0030): the merge run and the gate's merge.
//   src/reviewer/merge-run.ts
//     MERGE_RUN_REFUSALS { badOutcomePath, noRepository, factoryRepository, notProposed, badProductGraph,
//       nothingToMerge: "nothing_to_merge", capReached }
//     proposeMergesForOutcome({ outcomeFile, readOutcome, factoryRepository, readFile, readRecords, model, caps, now })
//       -> { ok: true, patch: { repository, groups }, exact, shown, usage } | refusal
//     It applies code's exact merge to its own copy of the records first (exact: how many findings that merges away),
//     then shows the reporter the findings still open (shown); with no open finding it refuses nothing_to_merge with
//     no model call.
//   src/reviewer/merge-patch.ts  encodeMergePatch(patch), decodeMergePatch(text) (throws on anything else)
//   src/gate/design-records.ts designRecords(app).merge(patch) -> { ok: true, exact, reporter, commit? } | refusal:
//     in one records commit, code's exact merge, then the reporter's groups, checked again; a bad group refuses the
//     whole merge and nothing is written.
// No network calls. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { MERGE_RUN_REFUSALS, proposeMergesForOutcome } from "../../src/reviewer/merge-run.ts";
import { decodeMergePatch, encodeMergePatch } from "../../src/reviewer/merge-patch.ts";
import { designRecords } from "../../src/gate/design-records.ts";
import { DESIGN_MERGE_REFUSALS, openDesignFindings, recordDesignReview } from "../../src/store/design-findings.ts";
import { parseProductJobs, productStore } from "../../src/build-job/product-jobs.ts";
import { RecordingStore } from "../../src/store/github-records.ts";
import type { ModelRequest, RunCaps } from "../../src/run/run.ts";
import { FACTORY, GRAPH, OUTCOME, OUTCOME_FILE, PRD, PRD_PATH, PRODUCT } from "../J-103/tictactoe.ts";
import { appOptions, BRANCH, github, GRAPH as FAKE_GRAPH, PRD as FAKE_PRD, PRD_PATH as FAKE_PRD_PATH, reader, writes } from "../J-106/records-fake.ts";

const NOW = new Date("2026-12-20T22:00:00Z");
const CAPS: RunCaps = { calls: 2, tokens: 100_000, costUsd: 1, deadline: new Date(NOW.getTime() + 60_000) };
const RUN = "https://github.com/tjgionet/tictactoe/actions/runs/50580117737/job/156071185661";

/** Records files holding the given design reviews, written through the store's own rules. */
async function recordsWith(graph: string, prdPath: string, prd: string, reviews: [string, string[]][]) {
  const s = new RecordingStore(await productStore(parseProductJobs(graph, (p) => (p === prdPath ? prd : undefined))));
  const ids: string[] = [];
  for (const [job, whats] of reviews) ids.push(...await recordDesignReview(s, { job, runLink: RUN, findings: whats.map((what) => ({ what, why: "w" })), at: NOW }));
  const files: Record<string, string> = { "state/nodes.jsonl": "", "state/edges.jsonl": "" };
  for (const r of s.records) files[r.op === "edge" ? "state/edges.jsonl" : "state/nodes.jsonl"] += JSON.stringify(r) + "\n";
  return { files, ids };
}

function run(records: Record<string, string>, output: string) {
  const requests: ModelRequest[] = [];
  const result = proposeMergesForOutcome({
    outcomeFile: OUTCOME_FILE, readOutcome: () => OUTCOME, factoryRepository: FACTORY,
    readFile: async (repository, path) => (repository === PRODUCT ? { "graph.md": GRAPH, [PRD_PATH]: PRD }[path] : undefined),
    readRecords: async () => (f) => records[`state/${f}`],
    model: async (r) => { requests.push(r); return { output, tokens: 500, costUsd: 0.005 }; },
    caps: CAPS, now: () => NOW,
  });
  return { result, requests };
}

test("the run merges exact duplicates in its own copy, shows the reporter the rest, and hands on its groups", async () => {
  const { files, ids } = await recordsWith(GRAPH, PRD_PATH, PRD, [["J-2", ["No turn indicator", "Pale O"]], ["J-3", ["no turn indicator!", "Nothing says whose turn it is"]]]);
  const w = run(files, JSON.stringify({ groups: [[ids[0], ids[3]]] }));
  const r = await w.result;
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepEqual(r.patch, { repository: PRODUCT, groups: [[ids[0], ids[3]]] });
  assert.equal(r.exact, 1);
  assert.equal(r.shown, 3);
  assert.equal(w.requests.length, 1);
  assert.ok(!w.requests[0]!.prompt.includes(ids[2]!), "a finding merged by code is not shown");
});

test("no open finding is nothing to merge, with no model call; a bad answer refuses", async () => {
  const w = run({}, "{}");
  const r = await w.result;
  assert.equal(!r.ok && r.reason, MERGE_RUN_REFUSALS.nothingToMerge);
  assert.equal(w.requests.length, 0);
  const { files } = await recordsWith(GRAPH, PRD_PATH, PRD, [["J-2", ["a", "b"]]]);
  const b = await run(files, "they are all fine").result;
  assert.equal(!b.ok && b.reason, "bad_output");
});

test("the merge patch is decoded strictly", () => {
  const p = { repository: PRODUCT, groups: [["2703e0c1-b09b-4fbf-bdf4-533fd8f5d07f", "9c975ff2-7e77-4002-8274-f60b0418f259"]] };
  assert.deepEqual(decodeMergePatch(encodeMergePatch(p)), p);
  const enc = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64");
  for (const v of [{ ...p, extra: 1 }, { ...p, groups: [["not-a-uuid", "x"]] }, { ...p, repository: "x" }, { repository: PRODUCT }, { ...p, groups: "g" }]) {
    assert.throws(() => decodeMergePatch(enc(v)));
  }
  assert.deepEqual(decodeMergePatch(enc({ ...p, groups: [] })).groups, [], "no groups still merges exact duplicates");
});

test("the gate merges in one commit: code's exact merge, then the reporter's groups, checked again", async () => {
  const { files, ids } = await recordsWith(FAKE_GRAPH, FAKE_PRD_PATH, FAKE_PRD, [["J-1", ["No turn indicator", "Pale O"]], ["J-2", ["No turn indicator.", "Nothing says whose turn it is", "O is pale"]]]);
  const JOBS = parseProductJobs(FAKE_GRAPH, (p) => (p === FAKE_PRD_PATH ? FAKE_PRD : undefined));
  const g = github();
  g.commitRecords(files);
  const r = await designRecords(appOptions(g)).merge({ repository: PRODUCT, groups: [[ids[0]!, ids[3]!], [ids[1]!, ids[4]!]] });
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepEqual(r.exact, [{ kept: ids[0], merged: [ids[2]] }]);
  assert.deepEqual(r.reporter, [{ kept: ids[0], merged: [ids[3]] }, { kept: ids[1], merged: [ids[4]] }]);
  const open = await openDesignFindings(await productStore(JOBS, reader(g.recordsFiles())));
  assert.deepEqual(open.map((o) => [o.id, o.jobs]), [[ids[0], ["J-1", "J-2"]], [ids[1], ["J-1", "J-2"]]]);

  // A group naming a finding code merged away is refused, and nothing at all is written.
  const h = github();
  h.commitRecords(files);
  const before = writes(h).length;
  const head = h.world.refs[BRANCH];
  const bad = await designRecords(appOptions(h)).merge({ repository: PRODUCT, groups: [[ids[2]!, ids[3]!]] });
  assert.equal(!bad.ok && bad.reason, DESIGN_MERGE_REFUSALS.badGroup);
  assert.equal(writes(h).length, before);
  assert.equal(h.world.refs[BRANCH], head);
});
