// J-207 (ADR-0029): a job may change what puts its work in front of the person. The failure that led to it: Pong's J-2 was to draw
// the play area, but its anchors were two new files, and the page that must load them was in another, so its code was refused
// (https://github.com/tjgionet/minimum-viable-factory/actions/runs/52131049279). Twelve of its 13 jobs were planned so.
// Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { PRODUCT_OWNER_INSTRUCTIONS } from "../../src/product-owner/product-owner.ts";

test("the product owner is told to give a job every place its work must reach, and never tests/", () => {
  const text = PRODUCT_OWNER_INSTRUCTIONS.replaceAll("\n", " ");
  assert.match(text, /anchors are the only places the job's code may change/);
  assert.match(text, /including the page or server that must load what it adds/);
  assert.match(text, /Give "src\/" unless the job must not touch part of it/);
  assert.match(text, /Never name tests\//);
});
