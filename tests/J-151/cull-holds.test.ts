// J-151 (ADR-0045; kit 0.17.0): the owner, 2026-12-24: "if something is redundant and adding nothing substantive and
// different it should be culled." A line such as "everything earlier still works" restates what the proof check
// already requires, so it is culled from the PRD rather than served; the `holds` link J-150 added for it is removed,
// and J-150's tests with it (ADR-0041: removed with the owner's word).
//   src/planning/criteria.ts splitCriterion refuses a "holds" part like any part it does not know.
//   src/consistency/repo.ts KIT_VERSION is 0.17.0 or later.
// Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { splitCriterion } from "../../src/planning/criteria.ts";
import { KIT_VERSION } from "../../src/consistency/repo.ts";

test("a criterion cannot hold earlier mandates", () => {
  assert.throws(() => splitCriterion("Earlier outcomes still hold [subject: earlier outcomes; serves 2; holds PRD-001]"), /holds PRD-001/);
  assert.equal(splitCriterion("Board fits [subject: board; serves 1]").text, "Board fits");
});

// Changed 2026-12-24 with the owner's yes (ADR-0041): "0.17.0 or later", not exactly 0.17.0, so a later kit
// release (0.18.0, J-154) does not break it.
test("the factory follows kit 0.17.0 or later, and J-150's tests are gone", () => {
  const [major, minor] = KIT_VERSION.split(".").map(Number) as [number, number];
  assert.ok(major > 0 || minor >= 17, `kit ${KIT_VERSION} is older than 0.17.0`);
  assert.equal(existsSync(new URL("../J-150/", import.meta.url)), false);
});
