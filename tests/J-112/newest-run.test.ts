// J-112 (ADR-0032 point 5): the design reviewer reads each job's screenshots from the newest recorded run on main, not
// from the run that first proved the job. Once main's runs are recorded (J-111), a job reviewed with its build's run
// is due again with main's newer run.
//   src/store/design-findings.ts designReviewTargets(store, jobIds, requiredChecks, now) -> [{ job, runLink }]
// No network calls. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { designReviewTargets, recordDesignReview } from "../../src/store/design-findings.ts";
import { C1, C2, CHECKS, job, NOW, RUN1, RUN2, RUN3, run, storeOf, T1, T2, T3 } from "./fixture.ts";

test("a job reviewed with the run that proved it is due again with main's newer run", async () => {
  const s = await storeOf([job("J-1", ["src/"])]);
  await run(s, "J-1", { at: T1, commit: C1, runLink: RUN1 });
  assert.deepEqual(await designReviewTargets(s, ["J-1"], CHECKS, NOW), [{ job: "J-1", runLink: RUN1 }]);
  await recordDesignReview(s, { job: "J-1", runLink: RUN1, findings: [], at: T1 });
  assert.deepEqual(await designReviewTargets(s, ["J-1"], CHECKS, NOW), []);

  await run(s, "J-1", { at: T2, commit: C2, runLink: RUN2 });
  assert.deepEqual(await designReviewTargets(s, ["J-1"], CHECKS, NOW), [{ job: "J-1", runLink: RUN2 }]);

  // A newer run that fails leaves the job unproven: nothing to read until it passes.
  await run(s, "J-1", { at: T3, commit: C2, runLink: RUN3, passed: false });
  assert.deepEqual(await designReviewTargets(s, ["J-1"], CHECKS, NOW), []);
});
