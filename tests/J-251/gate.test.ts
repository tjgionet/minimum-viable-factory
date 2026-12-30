// J-251 (ADR-0032, ADR-0041, ADR-0054): a test that fails at random does not refuse good code. Found with Pong v4: a long accepted test
// failed 3 times in 50 on main and refused J-20's good code (tjgionet/pong#115); a person found it.
//   src/gate/job-apply-cli.ts  FIRST=yes: opens the code and hands on the outputs resume, and suspects and commit when only other jobs'
//     tests refused it; then, with RESUME, SUSPECTS, SUSPECTS_AT, OWN_TESTS and MAIN_TESTS, decides
// Each test runs that command itself (run-gate.ts). No network. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { readNames } from "../../src/measure/repeat.ts";

const OTHER = "tests/J-5/ball.spec.ts", TITLE = "[J-5#3] the ball crosses in 3 seconds", OWN = "tests/J-1/scaffold.test.ts";
const other = (passed: number, failed: number) => ({ file: OTHER, title: TITLE, project: "phone", passed, failed });
const own = (passed: number, failed: number) => ({ file: OWN, title: "", project: "", passed, failed });
const gate = (scenario: Record<string, unknown>): Promise<any> => new Promise((done, fail) => {
  const { NODE_TEST_CONTEXT: _, ...env } = process.env;
  execFile(process.execPath, [fileURLToPath(new URL("./run-gate.ts", import.meta.url)), JSON.stringify(scenario)], { env, timeout: 60_000 }, (e, out, err) => (e ? fail(new Error(`${err}\n${out}`)) : done(JSON.parse(out))));
});

test("[J-251#1] a failure that main never shows refuses the code, as today, and so does one that nothing is known of", async () => {
  for (const main of [[other(50, 0)], [other(0, 50)], [], undefined, [{ ...other(47, 3), project: "desktop" }]]) {
    const r = await gate({ checks: [[OTHER], "pass"], own: [own(10, 0)], main });
    assert.deepEqual(readNames(r.first.out.suspects), [{ file: OTHER, title: TITLE, project: "phone" }]);
    assert.deepEqual([r.merged, r.heads, r.second.code, r.refused.length, r.random.length], [false, 1, 1, 1, 0], JSON.stringify(main));
    assert.match(r.refused[0].detail, /tests of other jobs fail with this code/);
    assert.equal(r.held, true, "its own tests stay as they are");
    assert.equal(r.pulls[1], "closed");
  }
});

test("[J-251#2] one that main shows at random runs the checks again and costs no try; it is recorded, and is a follow-up", async () => {
  const r = await gate({ checks: [[OTHER], "pass"], own: [own(10, 0)], main: [other(47, 3)] });
  assert.equal(r.first.merged, false);
  assert.deepEqual([r.merged, r.heads, r.refused], [true, 2, []], "merged only once every check had passed");
  assert.deepEqual(r.random.map((f: any) => [f.file, f.title, f.passed, f.failed, f.job, f.commit]), [[OTHER, TITLE, 47, 3, "J-1", "a".repeat(40)]]);
  assert.deepEqual(r.followUps, [`fails-at-random: A test fails at random: ${TITLE}`]);
});

test("[J-251#3] code that fails again is refused, and that is one try", async () => {
  const r = await gate({ checks: [[OTHER], [OTHER], "pass"], own: [own(10, 0)], main: [other(47, 3)] });
  assert.deepEqual([r.merged, r.heads, r.second.code, r.refused.length], [false, 2, 1, 1]);
});

test("[J-251#4] a failure in the job's own tests, or beside one, is the code's: nothing runs on main", async () => {
  for (const failed of [[OWN], [OTHER, OWN]]) {
    const r = await gate({ checks: [failed] });
    assert.deepEqual([r.first.out, r.second, r.merged, r.refused.length], [{}, undefined, false, 1], failed.join());
  }
});

test("[J-251#5] every one of the tests that refused it must be random", async () => {
  const second = "tests/J-6/wall.test.ts", refusedBy = [OTHER, second];
  const one = await gate({ checks: [refusedBy, "pass"], main: [other(47, 3), { ...own(50, 0), file: second }] });
  assert.deepEqual([one.merged, one.refused.length, one.random.length], [false, 1, 0]);
  const both = await gate({ checks: [refusedBy, "pass"], main: [other(47, 3), { ...own(49, 1), file: second }] });
  assert.deepEqual([both.merged, both.refused.length, both.random.length], [true, 0, 2]);
});

test("[J-251#6] a job whose own new test passes and fails does not merge, and its tests are written again", async () => {
  const r = await gate({ checks: ["pass"], own: [own(8, 2)] });
  assert.deepEqual([r.first.code, r.first.merged, r.merged, r.second.code], [0, false, false, 1], "every check had passed");
  assert.equal(r.held, false, "the tests are held no more, so they are written before the code again");
  assert.deepEqual(r.refused.map((x: any) => x.stage), ["tests"]);
  assert.match(r.refused[0].detail, /scaffold\.test\.ts passed 8 times and failed 2.*say the same each time/);
  assert.equal(r.toWriter, 1, "whoever writes them again is told why");
  assert.deepEqual(r.pulls, ["closed", "closed"]);
  assert.equal((await gate({ checks: [[OTHER], "pass"], own: [own(8, 2)], main: [other(47, 3)] })).merged, false, "whatever else refused it");
});

test("[J-251#7] tests that say the same each time let it merge; so does not knowing, and tests that are locked on main", async () => {
  for (const mine of [[own(10, 0)], []]) assert.deepEqual((await gate({ checks: ["pass"], own: mine })).merged, true);
  const unknown = await gate({ checks: ["pass"] });
  assert.equal(unknown.merged, true);
  assert.ok(unknown.said.some((l: string) => /own tests did not run again/.test(l)), "and it says so");
  const onMain = await gate({ checks: ["pass"], onMain: true });
  assert.deepEqual([onMain.first.merged, onMain.second], [true, undefined], "nothing to wait for");
});
