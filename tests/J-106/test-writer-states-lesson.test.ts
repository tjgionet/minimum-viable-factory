// J-106 (ADR-0029, an agent change): the test writer is told to test what a person sees by comparing an element
// across its states, not against fixed thresholds that an ordinary page already meets. Building tictactoe J-10, the
// test counted any border of 2 px or more, and any outline-width above 0, as "tappable"; every cell has a 3 px grid
// border and browsers report a 3 px outline-width with no outline drawn, so the test passed on code with no tappable
// style and refused correct code (tictactoe#57, run 50703062453). J-2's test had the same flaw: it read a span's font
// size as the mark's height (tictactoe#46).
// No network calls. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { TEST_WRITER_INSTRUCTIONS } from "../../src/build-job/build-job.ts";

test("the test writer is told to compare an element's states, not thresholds the page already meets", () => {
  assert.match(TEST_WRITER_INSTRUCTIONS, /states/);
  assert.match(TEST_WRITER_INSTRUCTIONS, /already/);
  assert.match(TEST_WRITER_INSTRUCTIONS, /outline-style/);
});
