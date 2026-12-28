// J-222 (ADR-0029): the testing agent is told to test what happens in the running product there. Pong's J-13 had eleven unit
// tests of one function, all green, and the game never called it.
// Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { TEST_WRITER_INSTRUCTIONS } from "../../src/build-job/build-job.ts";

const text = TEST_WRITER_INSTRUCTIONS.replaceAll("\n", " ");

test("the testing agent is told to test what happens in the running product by running it", () => {
  assert.match(text, /what happens in the running product[^.]* is tested there/);
  assert.match(text, /unit test[^.]* passes while the product never uses/);
});

test("where the product has a page, at least one of a job's tests opens it", () => {
  assert.match(text, /at least one of the job's tests opens the page[^.]* fails unless the new behaviour is there/);
});
