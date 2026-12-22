// J-106 (ADR-0029, an agent change): the test writer is told its test files must pass the product's strict type
// check, and that a test never writes the text it then checks. Building tictactoe J-12, three setTimeout overrides
// in the locked tests failed the type check, so no implementation could pass it, and a test wrote "Bot wins!" into
// the announcement and then asserted that text had a picture (tictactoe#61, build-job run 50713042050; fixed with
// the owner's approval in tictactoe#62).
// No network calls. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { TEST_WRITER_INSTRUCTIONS } from "../../src/build-job/build-job.ts";

test("the test writer is told about the type check and not to check text it wrote", () => {
  assert.match(TEST_WRITER_INSTRUCTIONS, /typecheck/);
  assert.match(TEST_WRITER_INSTRUCTIONS, /tsconfig\.json/);
  assert.match(TEST_WRITER_INSTRUCTIONS, /never write/i);
});
