// J-106 (ADR-0029, an agent change): the implementer is told not to animate anything a person taps without end.
// Building tictactoe J-13, the code gave the play-again button an endless pulse (animation: … infinite); browser
// tests wait for an element to hold still before tapping it, so taps on the button timed out in J-5, J-6 and J-10's
// locked tests (tictactoe#65, build-job run 50720503598).
// No network calls. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { IMPLEMENTER_INSTRUCTIONS } from "../../src/build-job/build-job.ts";

test("the implementer is told not to animate a control without end", () => {
  assert.match(IMPLEMENTER_INSTRUCTIONS, /infinite/);
  assert.match(IMPLEMENTER_INSTRUCTIONS, /hold still|stable/);
});
