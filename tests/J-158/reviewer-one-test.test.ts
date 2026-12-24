// J-158 (ADR-0029, ADR-0045; kit 0.19.0): before tests are locked, the reviewer challenges a criterion one test cannot
// check, so the product owner splits it. The failure it fixes: with one test per criterion (J-155), a criterion that
// bundles distinct behaviours (tictactoe's PRD-005-C8) can only be covered by one sprawling test, or not at all, and
// nothing read the criteria for it.
//   src/reviewer/reviewer.ts REVIEWER_INSTRUCTIONS.
// Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { REVIEWER_INSTRUCTIONS } from "../../src/reviewer/reviewer.ts";

test("the reviewer challenges a criterion that bundles behaviours one test cannot check", () => {
  const r = REVIEWER_INSTRUCTIONS;
  assert.match(r, /one test/i);
  assert.match(r, /bundles/i);
  assert.match(r, /split/i);
});
