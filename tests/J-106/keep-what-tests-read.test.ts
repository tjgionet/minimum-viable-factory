// J-106 (ADR-0029, an agent change): the implementer keeps what earlier jobs' locked tests read when it changes how
// something looks. Building tictactoe J-11 ("X and O differ in shape"), it drew the marks as shapes and removed the
// letters, so J-2's and J-3's locked tests, which read a cell's text, failed (tictactoe#44, run 50693081240).
// No network calls. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { IMPLEMENTER_INSTRUCTIONS } from "../../src/build-job/build-job.ts";

test("the implementer is told to keep the text and attributes earlier tests read when it restyles something", () => {
  assert.match(IMPLEMENTER_INSTRUCTIONS, /keep (the|its) text/i);
  assert.match(IMPLEMENTER_INSTRUCTIONS, /earlier jobs' tests/i);
  assert.match(IMPLEMENTER_INSTRUCTIONS, /add to (it|the text)|alongside/i);
});
