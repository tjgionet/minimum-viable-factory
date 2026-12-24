// J-157 (ADR-0029, ADR-0045; kit 0.19.0): the product owner writes each criterion as one behaviour one test can check.
// The failure it fixes: criteria such as tictactoe's PRD-005-C8 ("All behaviour from PRD-001 through PRD-004 ...
// continues to work") bundle many behaviours, so no single test can check them, and with one test per criterion
// (J-155) such a criterion cannot be covered without a sprawling test.
//   src/product-owner/product-owner.ts PRODUCT_OWNER_PLANNING_RULES.
// Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { PRODUCT_OWNER_PLANNING_RULES } from "../../src/product-owner/product-owner.ts";

test("the product owner writes one checkable behaviour per criterion, and splits one that bundles several", () => {
  const r = PRODUCT_OWNER_PLANNING_RULES;
  assert.match(r, /one test/i);
  assert.match(r, /one behaviour/i);
  assert.match(r, /table/i);
  assert.match(r, /split/i);
  assert.match(r, /still works|still work/i, "it says not to restate that earlier outcomes still work");
});
