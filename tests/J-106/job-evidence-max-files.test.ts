// J-106: the gate records evidence only for a code pull request of at most MAX_FILES files, the most a job's code may
// change (src/build-job/job-patch.ts). A merged pull request with more is not the job's code, and nothing is written.
// Complements tests/J-106/job-evidence.test.ts, which had no case at the limit. No network calls: GitHub is faked.
// Locked once merged: an implementation pull request may not change it (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { EVIDENCE_REFUSALS, jobEvidence } from "../../src/gate/job-evidence.ts";
import { MAX_FILES } from "../../src/build-job/job-patch.ts";
import { appOptions, BRANCH, FACTORY, github, J1_PULL, PRODUCT, writes, type Pull } from "./records-fake.ts";

const J1 = { repository: PRODUCT, pr: "6", job: "J-1" };
/** J-1's pull request with exactly n files, all under J-1's anchors (src/). */
function withFiles(n: number): Record<string, Pull> {
  const p = J1_PULL();
  p.files = Array.from({ length: n }, (_, i) => ({ filename: `src/part-${i}.ts`, status: "added" }));
  return { "6": p };
}

test("a code pull request of MAX_FILES files is the job's code; one more file is not, and nothing is written", async () => {
  assert.equal(MAX_FILES, 40);
  const at = github({ pulls: withFiles(MAX_FILES) });
  const ok = await jobEvidence(appOptions(at, FACTORY)).record(J1);
  assert.ok(ok.ok, JSON.stringify(ok));

  const over = github({ pulls: withFiles(MAX_FILES + 1) });
  const r = await jobEvidence(appOptions(over, FACTORY)).record(J1);
  assert.equal(!r.ok && r.reason, EVIDENCE_REFUSALS.notTheJobsCode, JSON.stringify(r));
  assert.match(!r.ok ? r.detail : "", new RegExp(`${MAX_FILES + 1}`));
  assert.deepEqual(writes(over), []);
  assert.equal(over.world.refs[BRANCH], undefined);
});
