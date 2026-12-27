// J-198 (ADR-0029, ADR-0044): the product owner writes no criterion for what the factory already checks or a new repository
// already holds. The failure that led to it: the first of Pong's 13 jobs only restated ER-001, ER-002, ADR-0024, ADR-0027 and the
// starter files, and every other job waited for it (run 52063323660). Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { PRODUCT_OWNER_CONSTRAINT_RULES } from "../../src/product-owner/product-owner.ts";

test("the product owner is told to write no criterion or job for a constraint or a starter file", () => {
  assert.match(PRODUCT_OWNER_CONSTRAINT_RULES, /The factory checks each constraint itself/);
  assert.match(PRODUCT_OWNER_CONSTRAINT_RULES, /starts with its package files, type check, browser test settings and CI/);
  assert.match(PRODUCT_OWNER_CONSTRAINT_RULES, /Write no criterion and no job that only restates either/);
  assert.match(PRODUCT_OWNER_CONSTRAINT_RULES, /The first job builds something the outcome asks for/);
});
