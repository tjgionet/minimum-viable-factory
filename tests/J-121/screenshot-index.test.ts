// J-121 (ADR-0038; kit SPEC E11, "index, then retrieval"): the design reviewer's index of screenshots is read from the
// archive's central directory alone; nothing is unpacked to build it.
//   src/reviewer/screenshots.ts
//     screenshotIndex(archive, jobs) -> [{ name, job, bytes, copies }]: the PNGs in a test-results/ folder named for
//       one of the jobs ("<job>-…", as jobScreenshots), byte-identical copies (same CRC-32 and size) as one line named
//       by the first of their paths in name order, with that path's job; in name order. Anything outside
//       test-results/ (the HTML report's copies) is left out. Throws ArchiveError for an unreadable index.
//     ArchiveError is exported; unzipFiles(archive, names) unpacks only the named files (as before).
// No network calls. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { ArchiveError, screenshotIndex, unzipFiles } from "../../src/reviewer/screenshots.ts";
import { png, zip } from "../J-109/fixture.ts";

const START = png(3, 3, [255, 255, 255]);
const WIN = png(3, 3, [0, 200, 0]);
const OTHER = png(2, 2, [9, 9, 9]);
const files = [
  { name: "test-results/J-2-board-J-2-grid-phone/test-finished-1.png", bytes: START },
  { name: "test-results/J-2-board-J-2-grid-desktop/test-finished-1.png", bytes: START },
  { name: "test-results/J-2-board-J-2-win-phone/test-finished-1.png", bytes: WIN },
  { name: "test-results/J-21-invite-J-21-hand-phone/test-finished-1.png", bytes: OTHER },
  { name: "test-results/J-3-move-J-3-tap-phone/test-finished-1.png", bytes: START },
  { name: "playwright-report/data/0a1b.png", bytes: WIN },
  { name: "test-results/J-2-board-J-2-grid-phone/trace.zip", bytes: new Uint8Array([1, 2, 3]) },
];

test("one line per distinct screenshot of the given jobs, copies merged, in name order", () => {
  const idx = screenshotIndex(zip(files), ["J-2"]);
  assert.deepEqual(idx, [
    { name: "test-results/J-2-board-J-2-grid-desktop/test-finished-1.png", job: "J-2", bytes: START.length, copies: 2 },
    { name: "test-results/J-2-board-J-2-win-phone/test-finished-1.png", job: "J-2", bytes: WIN.length, copies: 1 },
  ]);
});

test("J-2 does not match J-21's folders; several jobs share one index, copies merged and named for the first job listed", () => {
  // J-3's screen is a byte-identical copy of J-2's: it is J-3's line when J-3 comes first (the job under review), so
  // a job whose screens look exactly like an earlier job's still has them as its own (tictactoe v4: J-27 and J-20).
  const idx = screenshotIndex(zip(files), ["J-3", "J-2", "J-21"]);
  assert.deepEqual(idx.map((e) => [e.name, e.job, e.copies]), [
    ["test-results/J-2-board-J-2-win-phone/test-finished-1.png", "J-2", 1],
    ["test-results/J-21-invite-J-21-hand-phone/test-finished-1.png", "J-21", 1],
    ["test-results/J-3-move-J-3-tap-phone/test-finished-1.png", "J-3", 3],
  ]);
  assert.deepEqual(screenshotIndex(zip(files), ["J-2", "J-3"]).map((e) => [e.name, e.job, e.copies]), [
    ["test-results/J-2-board-J-2-grid-desktop/test-finished-1.png", "J-2", 3],
    ["test-results/J-2-board-J-2-win-phone/test-finished-1.png", "J-2", 1],
  ]);
  assert.deepEqual(screenshotIndex(zip(files), ["J-9"]), []);
});

test("the index is read without unpacking: it works on an archive whose file data cannot be read", () => {
  const archive = zip(files);
  const broken = new Uint8Array(archive);
  // Break the first local file header; the central directory, at the end, is untouched.
  broken[0] = 0; broken[1] = 0;
  assert.equal(screenshotIndex(broken, ["J-2"]).length, 2);
  assert.throws(() => unzipFiles(broken, [files[0]!.name]));
});

test("only the named files are unpacked, and an unreadable index is refused", () => {
  const shots = unzipFiles(zip(files), ["test-results/J-2-board-J-2-win-phone/test-finished-1.png"]);
  assert.deepEqual(shots.map((s) => s.name), ["test-results/J-2-board-J-2-win-phone/test-finished-1.png"]);
  assert.deepEqual(Buffer.from(shots[0]!.bytes), Buffer.from(WIN));
  assert.throws(() => screenshotIndex(new Uint8Array([1, 2, 3, 4]), ["J-2"]), ArchiveError);
});
