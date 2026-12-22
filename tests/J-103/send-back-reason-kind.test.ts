// J-103 (ADR-0025): sendBackReasons reads only the owner's send-back records. Another record in the product's records
// that names a job and carries a reason (a dismissal, a finding) is not a send-back, and its text never reaches the
// revision as the owner's reason. Complements tests/J-103/send-back-reason.test.ts. No network calls.
// Locked once merged: an implementation pull request may not change it (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { SEND_BACK_RECORD, sendBackReasons } from "../../src/reviewer/rounds.ts";
import { parseProductJobs, productStore } from "../../src/build-job/product-jobs.ts";
import { RecordingStore } from "../../src/store/github-records.ts";
import { GRAPH, PRD_PATH } from "./tictactoe.ts";
import { PRD_NOW, RECORDS_NOW } from "./tictactoe-now.ts";

test("only a send-back record gives a job the owner's reason", async () => {
  const jobs = parseProductJobs(GRAPH, (p) => (p === PRD_PATH ? PRD_NOW : undefined));
  const s = new RecordingStore(await productStore(jobs, (f) => RECORDS_NOW[`state/${f}`]));
  const at = "2026-12-19T18:00:00.000Z";
  for (const kind of ["challenge-resolution", "finding", "review", "note"]) {
    await s.addNode({ id: `not-${kind}`, graph: "exploration", kind, title: kind, payload: { jobId: "J-4", by: "tjgionet", reason: `from a ${kind}`, at } });
  }
  assert.deepEqual(await sendBackReasons(s, ["J-4"]), new Map());
  await s.addNode({ id: "sb", graph: "exploration", kind: SEND_BACK_RECORD, title: "send-back of J-4", payload: { jobId: "J-4", by: "tjgionet", reason: "the owner's", at } });
  assert.deepEqual(await sendBackReasons(s, ["J-4"]), new Map([["J-4", "the owner's"]]));
});
