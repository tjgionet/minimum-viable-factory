// J-109 (ADR-0026: "a proven UI job"): the design reviewer reads only jobs with browser tests. A job proven only by
// unit tests (no tests/<job>/*.spec.ts among the tests that prove it) is skipped as no_browser_tests, and its proving
// run's screenshots are never read: on Tic Tac Toe, J-1 was proven before the product had browser tests, and its run
// has no ui-screenshots artifact, which refused the whole first live run (2026-12-20).
// J-121 (ADR-0038): the run reads an archive (readArchive) and reviews by retrieval; the owner approved this
// locked-test change (ADR-0028).
// No network calls. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { designReviewForOutcome } from "../../src/reviewer/design-review-run.ts";
import type { ModelRequest, RunCaps } from "../../src/run/run.ts";
import { FACTORY, GRAPH, OUTCOME, OUTCOME_FILE, PRD, PRD_PATH, PRODUCT } from "../J-103/tictactoe.ts";
import { png, zip } from "./fixture.ts";

const NOW = new Date("2026-12-20T21:00:00Z");
const CAPS: RunCaps = { calls: 5, tokens: 100_000, costUsd: 1, deadline: new Date(NOW.getTime() + 60_000) };
const OLD_RUN = "https://github.com/tjgionet/tictactoe/actions/runs/50508957201/job/155848713401";
const RUN = "https://github.com/tjgionet/tictactoe/actions/runs/50580117737/job/156071185661";
const line = (o: unknown) => JSON.stringify(o) + "\n";
function records(proofs: [job: string, testFile: string, runLink: string][]) {
  const files = { "state/nodes.jsonl": "", "state/edges.jsonl": "", "state/evidence.jsonl": "" };
  for (const [job, t, runLink] of proofs) {
    files["state/nodes.jsonl"] += line({ op: "node", node: { id: t, graph: "exploration", kind: "test", title: t, status: "open" } });
    files["state/edges.jsonl"] += line({ op: "edge", edge: { src: t, dst: job, kind: "proves" } });
    for (const checkType of ["integration", "type_check"]) {
      files["state/evidence.jsonl"] += line({ op: "evidence", evidence: { testNode: t, checkType, runAt: "2026-12-20T04:22:45.000Z", passed: true, commit: "c".repeat(40), runLink } });
    }
  }
  return files as Record<string, string>;
}

test("a job proven only by unit tests is skipped, and its run's screenshots are never read", async () => {
  const recs = records([["J-1", "tests/J-1/scaffold.test.ts", OLD_RUN], ["J-2", "tests/J-2/board.spec.ts", RUN], ["J-2", "tests/J-2/logic.test.ts", RUN]]);
  const reads: string[] = [];
  const requests: ModelRequest[] = [];
  const r = await designReviewForOutcome({
    outcomeFile: OUTCOME_FILE, readOutcome: () => OUTCOME, factoryRepository: FACTORY,
    readFile: async (repository, path) => (repository === PRODUCT ? { "graph.md": GRAPH, [PRD_PATH]: PRD }[path] : undefined),
    readRecords: async () => (f) => recs[`state/${f}`],
    readArchive: async (runLink) => {
      reads.push(runLink);
      if (runLink === OLD_RUN) return { ok: false, reason: "no_artifact", detail: "no ui-screenshots" };
      return { ok: true, archive: zip([{ name: "test-results/J-2-board-x-phone/test-finished-1.png", bytes: png(2, 2) }]) };
    },
    model: async (q) => { requests.push(q); return { output: "", calls: [{ id: "f", name: "record_findings", input: { findings: [] } }], tokens: 10, costUsd: 0.001 }; },
    caps: CAPS, now: () => NOW,
  });
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepEqual(r.patch.reviews, [{ job: "J-2", runLink: RUN, findings: [], viewed: [], used: [] }]);
  assert.deepEqual(r.skipped, [{ job: "J-1", reason: "no_browser_tests" }]);
  assert.deepEqual(reads, [RUN], "J-1's run is never read");
  assert.equal(requests.length, 1);
});
