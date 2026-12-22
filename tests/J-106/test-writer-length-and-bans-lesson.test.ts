// J-106 (ADR-0029, an agent change): two lessons for the test writer, from v4 of tictactoe (2026-12-22).
// 1. Its reply must fit: building J-27 (three criteria), the test writer's reply ran past its 32,000-token output
//    limit and stopped with max_tokens before the file was written (build-job run 51057764153). Tests are a few focused
//    checks per criterion, not an exhaustive suite.
// 2. A criterion that forbids something on the page (a word, a symbol, an icon) is checked against everything drawn
//    there, not only text: J-24's test read a connector's text, so a two-ring "link" icon drawn as an SVG passed, and
//    J-24 was proven with the icon still on the page (tictactoe #117; the gap closed by tictactoe #118).
// No network calls. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { TEST_WRITER_INSTRUCTIONS } from "../../src/build-job/build-job.ts";

test("the test writer is told to keep its tests short enough to fit its reply", () => {
  assert.match(TEST_WRITER_INSTRUCTIONS, /a few focused/i);
  assert.match(TEST_WRITER_INSTRUCTIONS, /output limit/i);
});

test("the test writer is told that a forbidden thing is checked against everything drawn, not only text", () => {
  assert.match(TEST_WRITER_INSTRUCTIONS, /forbids/i);
  assert.match(TEST_WRITER_INSTRUCTIONS, /svg/i);
  assert.match(TEST_WRITER_INSTRUCTIONS, /emoji/i);
});
