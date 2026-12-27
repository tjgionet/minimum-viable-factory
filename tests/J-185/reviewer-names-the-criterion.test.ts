// J-185 (ADR-0050 point 4, ADR-0029): the reviewer is told that a challenge is to one criterion, by its place in the
// job's list. The failure that led to it: every challenge was recorded on a job, which is not what is proven (ADR-0047).
// Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { REVIEWER_INSTRUCTIONS } from "../../src/reviewer/reviewer.ts";

test("the reviewer's instructions ask for the criterion each challenge is to, in the answer's shape too", () => {
  assert.match(REVIEWER_INSTRUCTIONS, /Each challenge is to one criterion of its job: give its place in that job's list, from 1/);
  assert.match(REVIEWER_INSTRUCTIONS, /leave out, give the one it comes closest to/);
  assert.match(REVIEWER_INSTRUCTIONS, /"criterion": <its place/);
});
