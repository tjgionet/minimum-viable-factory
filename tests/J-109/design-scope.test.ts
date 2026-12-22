// J-109 (ADR-0026; ADR-0029, an agent change): the design reviewer judges a job against its own criteria, as the kit's
// review does (SPEC E1: "each job's criteria against its outcome and personas"). A problem with a part of the product
// the job does not make is not that job's finding. In the first full review (run 50671994725, 2026-12-20), J-3 and
// J-4 were faulted for a missing play-again button and status message, which are J-5's and J-6's.
// No network calls. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { DESIGN_REVIEWER_INSTRUCTIONS } from "../../src/reviewer/design-review.ts";

test("the instructions keep each finding to what the job itself makes", () => {
  assert.match(DESIGN_REVIEWER_INSTRUCTIONS, /only what this job's criteria are about/i);
  assert.match(DESIGN_REVIEWER_INSTRUCTIONS, /another job/i);
});
