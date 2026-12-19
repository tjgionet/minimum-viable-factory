// The implementer is told not to create folders or placeholder files for test output. Live run 50523552739: J-2's
// browser tests save screenshots under tests/J-2/screenshots/, and the implementer added tests/J-2/screenshots/.gitkeep
// to its patch; the gate refused the whole patch (path_not_allowed), as it must. Playwright creates those folders.
// Locked once merged: an implementation pull request may not change it (ADR-0005).
//
// Implementation: src/build-job/build-job.ts IMPLEMENTER_INSTRUCTIONS.
import { test } from "node:test";
import assert from "node:assert/strict";
import { IMPLEMENTER_INSTRUCTIONS } from "../../src/build-job/build-job.ts";

test("the implementer is told the tools make their own output folders, and that one path outside its anchors refuses the whole patch", () => {
  const i = IMPLEMENTER_INSTRUCTIONS;
  assert.match(i, /\.gitkeep/);
  assert.match(i, /screenshots/);
  assert.match(i, /create(s)? (their|its) own|creates? them/i);
  assert.match(i, /whole patch/);
});
