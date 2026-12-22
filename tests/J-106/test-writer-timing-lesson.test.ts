// J-106 (ADR-0029, an agent change): the test writer waits for what it checks, not for a fixed time, and bounds a
// retry loop by time, not by a count of short pauses.
// Why: when the owner slowed tictactoe's robot to about one second (v5, 2026-12-22), about twenty locked tests broke or
// flaked because they paused a fixed 300 to 600 ms after a tap and then checked, or played a game in a loop of nine or
// ten tries of 400 ms each (tictactoe #125, #130, #136; build-job runs 51133516170 and 51156414575). Every one needed
// an owner-approved locked-test change. A test that waits for the state it checks holds when timing changes.
// No network calls. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { TEST_WRITER_INSTRUCTIONS } from "../../src/build-job/build-job.ts";

test("the test writer is told to wait for a condition, never a fixed pause, before it checks", () => {
  assert.match(TEST_WRITER_INSTRUCTIONS, /waitForTimeout/);
  assert.match(TEST_WRITER_INSTRUCTIONS, /wait for the state/i);
});

test("the test writer is told to bound a retry loop by time, not by a count of short pauses", () => {
  assert.match(TEST_WRITER_INSTRUCTIONS, /loop/i);
  assert.match(TEST_WRITER_INSTRUCTIONS, /by time/i);
});
