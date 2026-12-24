// J-156 (ADR-0029, ADR-0045; kit 0.19.0): the test writer's instructions say one test per criterion. The failure it
// fixes: they said "a few focused tests per criterion" and allowed "[J-n#m, J-n#k]", so tictactoe has 440 tests for
// 158 criteria (PRD-001-C24 has 19) and 28 tests naming several criteria; the gate now refuses both (J-155).
//   src/build-job/build-job.ts TEST_WRITER_INSTRUCTIONS.
// Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { TEST_WRITER_INSTRUCTIONS } from "../../src/build-job/build-job.ts";

test("the test writer writes exactly one test per criterion, its cases as a table", () => {
  const t = TEST_WRITER_INSTRUCTIONS;
  assert.match(t, /exactly one test per criterion/i);
  assert.match(t, /table/i);
  assert.match(t, /names exactly one/i);
  assert.doesNotMatch(t, /\[J-n#m, J-n#k\]/);
  assert.doesNotMatch(t, /a few focused tests per criterion/i);
  assert.doesNotMatch(t, /at least one test/i);
});
