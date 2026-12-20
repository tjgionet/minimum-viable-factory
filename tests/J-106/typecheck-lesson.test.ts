// J-106 (ADR-0029, an agent change; ADR-0027): a product job is proven only with its type check, so the implementer
// is told its code must pass the product's strict type check, and that DOM values can be null. Building tictactoe
// J-11, all 130 tests passed but the code passed a `ChildNode | null` where a `Node` was needed, and the gate refused
// it on `typecheck` (tictactoe#45, run 50694137481).
// No network calls. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { IMPLEMENTER_INSTRUCTIONS } from "../../src/build-job/build-job.ts";

test("the implementer is told about the type check and about values that can be null", () => {
  assert.match(IMPLEMENTER_INSTRUCTIONS, /typecheck/);
  assert.match(IMPLEMENTER_INSTRUCTIONS, /tsconfig\.json/);
  assert.match(IMPLEMENTER_INSTRUCTIONS, /null/);
});
