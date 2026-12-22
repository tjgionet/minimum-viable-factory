// J-106: the gate waits long enough for a product's checks before it leaves a job's pull request unmerged.
// Why: build-job run 51133516170 (tictactoe J-28) opened its implementation PR, #129, and stopped waiting after
// 10 minutes (40 polls of 15 s); the product's `test` check took 14.5 minutes once the robot's turn became about one
// second. The build then had to be repeated, at the model's cost.
//   src/gate/job-apply-cli.ts calls applyAndMerge with attempts × pollMs of at least 20 minutes, polling every 15 s.
// No network calls. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("the gate waits at least 20 minutes for a job's checks, polling every 15 seconds", () => {
  const text = readFileSync(new URL("../../src/gate/job-apply-cli.ts", import.meta.url), "utf8");
  const m = /attempts:\s*(\d+),\s*pollMs:\s*([\d_]+)/.exec(text);
  assert.ok(m, "applyAndMerge's attempts and pollMs are set in job-apply-cli.ts");
  const attempts = Number(m[1]);
  const pollMs = Number(m[2]!.replace(/_/g, ""));
  assert.equal(pollMs, 15_000);
  assert.ok(attempts * pollMs >= 20 * 60_000, `waits ${(attempts * pollMs) / 60_000} minutes`);
});
