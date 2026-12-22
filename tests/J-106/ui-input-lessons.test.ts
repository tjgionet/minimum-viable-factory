// The implementer is told two lessons from live J-4 runs (tictactoe#20, #22). Both times the code locked the board with
// `pointer-events: none`: Playwright waits for an element to accept input, so a test's tap during the bot's pause
// landed afterwards instead of being ignored. Both times it also called Math.random for the bot's delay, which used up
// the values a test had queued to control the bot's picks. The tests were right; the same code passed once both changed.
// Locked once merged: an implementation pull request may not change it (ADR-0005).
//
// Implementation: src/build-job/build-job.ts IMPLEMENTER_INSTRUCTIONS.
import { test } from "node:test";
import assert from "node:assert/strict";
import { IMPLEMENTER_INSTRUCTIONS } from "../../src/build-job/build-job.ts";

test("the implementer is told to ignore input in code, not with pointer-events or the disabled attribute", () => {
  const i = IMPLEMENTER_INSTRUCTIONS;
  assert.match(i, /pointer-events/);
  assert.match(i, /disabled/);
  assert.match(i, /flag/i);
  assert.match(i, /wait/i);
});

test("the implementer is told to call Math.random only where the criteria ask for randomness", () => {
  const i = IMPLEMENTER_INSTRUCTIONS;
  assert.match(i, /Math\.random/);
  assert.match(i, /only where the criteria/i);
  assert.match(i, /control/i);
});

// Live run 50555724234 (tictactoe#23): with the line above in place, the code still picked the bot's delay with
// Math.random, reading the criterion's "no sooner than 100 ms and no later than 500 ms" as a range to randomize.
test("the implementer is told to use one fixed value when the criteria give a time as a range", () => {
  const i = IMPLEMENTER_INSTRUCTIONS;
  assert.match(i, /range/i);
  assert.match(i, /one fixed value/i);
});

// Live run 50566227833 (tictactoe#29): J-5's code added src/gameLogic.ts, and src/serve.ts, which stripped types with
// regular expressions, sent the browser broken JavaScript; the app never loaded and every browser test timed out.
test("the implementer is told to strip types with node:module's stripTypeScriptTypes, never regular expressions", () => {
  const i = IMPLEMENTER_INSTRUCTIONS;
  assert.match(i, /stripTypeScriptTypes/);
  assert.match(i, /node:module/);
  assert.match(i, /regular expressions/i);
});
