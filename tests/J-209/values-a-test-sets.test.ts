// J-209 (ADR-0029): a test expects what follows from the values it set itself. The failure that led to it: Pong's J-5 says a new
// ball keeps the speed of the ball that was lost; its test lost a ball it had set to speed 5 and expected the next at the starting
// speed, 3, so code that follows the plan was refused (https://github.com/tjgionet/minimum-viable-factory/actions/runs/52206499965).
// Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { TEST_WRITER_INSTRUCTIONS } from "../../src/build-job/build-job.ts";

test("the testing agent is told to work out what it expects from the values its test set, not from earlier ones", () => {
  const text = TEST_WRITER_INSTRUCTIONS.replaceAll("\n", " ");
  assert.match(text, /When a test sets a value itself/);
  assert.match(text, /work out what it expects from the value it set, by the criterion's words/);
  assert.match(text, /not from a value read before it set that one/);
});
