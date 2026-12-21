// J-112 (ADR-0032 point 5): the reporter's merge run leaves stale design findings out: code's exact merge on its copy
// skips them and the reporter is not shown them.
//   src/reviewer/merge-run.ts
//     proposeMergesForOutcome({ ..., changedSince?: (repository) => ChangedSince })
//       With changedSince, the findings src/proof/stale.ts staleDesignFindings calls stale are left out; with none
//       left, it refuses nothing_to_merge with no model call. Without it, every open finding is used, as before.
// No network calls. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { MERGE_RUN_REFUSALS, proposeMergesForOutcome } from "../../src/reviewer/merge-run.ts";
import { recordDesignReview } from "../../src/store/design-findings.ts";
import { parseProductJobs, productStore } from "../../src/build-job/product-jobs.ts";
import { RecordingStore } from "../../src/store/github-records.ts";
import { fileOf } from "../../src/store/records.ts";
import type { ModelRequest, RunCaps } from "../../src/run/run.ts";
import { FACTORY, GRAPH, OUTCOME, OUTCOME_FILE, PRD, PRD_PATH, PRODUCT } from "../J-103/tictactoe.ts";

const NOW = new Date("2026-12-21T22:00:00Z");
const CAPS: RunCaps = { calls: 2, tokens: 100_000, costUsd: 1, deadline: new Date(NOW.getTime() + 60_000) };
const RUN = "https://github.com/tjgionet/tictactoe/actions/runs/50799164550/job/1";
const C1 = "1".repeat(40);

/** Records with J-2's and J-3's tests run at C1 in RUN, and design findings read from RUN. */
async function records() {
  const s = new RecordingStore(await productStore(parseProductJobs(GRAPH, (p) => (p === PRD_PATH ? PRD : undefined))));
  for (const id of ["J-2", "J-3"]) {
    const t = `tests/${id}/a.spec.ts`;
    await s.addNode({ id: t, graph: "exploration", kind: "test", title: t });
    await s.addEdge({ src: t, dst: id, kind: "proves" });
    await s.recordEvidence({ testNode: t, checkType: "integration", runAt: new Date("2026-12-21T10:00:00Z"), passed: true, commit: C1, runLink: RUN });
  }
  const ids = [
    ...await recordDesignReview(s, { job: "J-2", runLink: RUN, findings: [{ what: "No turn indicator", why: "w" }, { what: "Pale O", why: "w" }], at: NOW }),
    ...await recordDesignReview(s, { job: "J-3", runLink: RUN, findings: [{ what: "Nothing says whose turn it is", why: "w" }], at: NOW }),
  ];
  const files: Record<string, string> = {};
  for (const r of s.records) files[fileOf(r)] = (files[fileOf(r)] ?? "") + JSON.stringify(r) + "\n";
  return { files, ids };
}

function run(files: Record<string, string>, output: string, cs?: { changed: readonly string[] | undefined; asked?: string[] }) {
  const requests: ModelRequest[] = [];
  const result = proposeMergesForOutcome({
    outcomeFile: OUTCOME_FILE, readOutcome: () => OUTCOME, factoryRepository: FACTORY,
    readFile: async (repository, path) => (repository === PRODUCT ? { "graph.md": GRAPH, [PRD_PATH]: PRD }[path] : undefined),
    readRecords: async () => (f) => files[f],
    model: async (r) => { requests.push(r); return { output, tokens: 500, costUsd: 0.005 }; },
    caps: CAPS, now: () => NOW,
    ...(cs !== undefined ? { changedSince: (repository: string) => async (commit: string) => { cs.asked?.push(`${repository} ${commit}`); return cs.changed; } } : {}),
  });
  return { result, requests };
}

test("with nothing changed since, every finding is shown", async () => {
  const { files, ids } = await records();
  const asked: string[] = [];
  const w = run(files, JSON.stringify({ groups: [[ids[0], ids[2]]] }), { changed: [], asked });
  const r = await w.result;
  assert.ok(r.ok, JSON.stringify(r));
  assert.equal(r.shown, 3);
  assert.deepEqual(asked, [`${PRODUCT} ${C1}`]);
});

test("after a change to src/, every finding on a job anchored at src/ is stale: nothing to merge, no model call", async () => {
  const { files } = await records();
  const w = run(files, "{}", { changed: ["src/main.ts"] });
  const r = await w.result;
  assert.equal(!r.ok && r.reason, MERGE_RUN_REFUSALS.nothingToMerge);
  assert.equal(w.requests.length, 0);
});

test("with changes that cannot be read, every finding is stale; without changedSince, none is", async () => {
  const { files, ids } = await records();
  const unreadable = await run(files, "{}", { changed: undefined }).result;
  assert.equal(!unreadable.ok && unreadable.reason, MERGE_RUN_REFUSALS.nothingToMerge);
  const w = run(files, JSON.stringify({ groups: [[ids[0], ids[2]]] }));
  const r = await w.result;
  assert.ok(r.ok, JSON.stringify(r));
  assert.equal(r.shown, 3);
});
