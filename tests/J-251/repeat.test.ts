// J-251 (ADR-0032, ADR-0041, ADR-0054): running a test again and again, and what follows for the job's tests and for the test itself.
//   src/measure/repeat.ts          repeat({ dir, files, only?, times, timeoutMs, run?, now? }); browserRepeats(json); readRepeats(text), readNames(text)
//   src/gate/random-failure.ts     othersTests(fact, job); atRandomOnMain(refusedBy, onMain); ownAtRandom(job, own)
//   src/store/random-failures.ts   recordRandomFailure, randomFailures: read by testChangeFacts (its "flaky") and followUps
//   src/store/held-tests.ts        heldTests: not those refused since they were accepted; acceptedTests: those too
//   .github/workflows/build-job.yml  own-tests, main-tests: the only jobs that run a product's code, with no credential
// No network. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { heldIn } from "../../src/build-job/held.ts";
import { checkWorkflowText } from "../../src/consistency/workflows.ts";
import type { AttemptFact } from "../../src/gate/attempt-fact.ts";
import { atRandomOnMain, othersTests, ownAtRandom } from "../../src/gate/random-failure.ts";
import { testChangeFacts } from "../../src/gate/test-change-facts.ts";
import { browserRepeats, encode, MAIN_TIMES, OWN_TIMES, readNames, readRepeats, repeat, type Run } from "../../src/measure/repeat.ts";
import { reviewHolds } from "../../src/reviewer/rounds.ts";
import { recordRefusedAttempt } from "../../src/store/attempts.ts";
import { recordDelivery } from "../../src/store/deliveries.ts";
import { followUps } from "../../src/store/follow-ups.ts";
import { heldTests } from "../../src/store/held-tests.ts";
import { MemoryGraphStore } from "../../src/store/memory.ts";
import { recordRandomFailure } from "../../src/store/random-failures.ts";

const BALL = "tests/J-5/ball.spec.ts", UNIT = "tests/J-6/wall.test.ts", TITLE = "the ball (3 s) + back";
const t = (projectName: string, status: string, result: string) => ({ projectName, status, results: [{ status: result }] });
const REPORT = JSON.stringify({ suites: [{ title: "J-5/ball.spec.ts", file: "J-5/ball.spec.ts", specs: [{ title: "alone", tests: [t("phone", "expected", "passed")] }], suites: [{ title: "speed", file: "J-5/ball.spec.ts", specs: [
  { title: TITLE, tests: [t("phone", "expected", "passed"), t("phone", "unexpected", "timedOut"), t("desktop", "expected", "passed"), t("phone", "expected", "passed"), t("desktop", "skipped", "skipped"), t("desktop", "unexpected", "interrupted")] }] }] }] });

test("[J-251#8] a repeated run is counted by test and browser project; one cut off or skipped says nothing", () => {
  assert.deepEqual(browserRepeats(REPORT), [
    { file: BALL, title: "alone", project: "phone", passed: 1, failed: 0 },
    { file: BALL, title: `speed › ${TITLE}`, project: "phone", passed: 2, failed: 1 },
    { file: BALL, title: `speed › ${TITLE}`, project: "desktop", passed: 1, failed: 0 },
  ]);
});

test("[J-251#9] only the tests named run, each as often as asked, within the time, and nothing of the workflow reaches the product's code", () => {
  const ran: { command: string[]; env: Record<string, string | undefined> }[] = [];
  let clock = 0;
  const run: Run = (command, o) => {
    ran.push({ command, env: o.env }); clock += 10;
    if (o.env["PLAYWRIGHT_JSON_OUTPUT_NAME"]) writeFileSync(o.env["PLAYWRIGHT_JSON_OUTPUT_NAME"], REPORT);
    return ran.length % 3 === 0 ? 1 : 0;
  };
  process.env["GITHUB_OUTPUT"] = "x"; process.env["PATCH"] = "x";
  try {
    const only = [{ file: BALL, title: `speed › ${TITLE}`, project: "phone" }, { file: UNIT, title: "", project: "" }];
    const seen = repeat({ dir: ".", files: [BALL, UNIT], only, times: 6, timeoutMs: 10_000, run, now: () => clock });
    assert.deepEqual(seen, [{ ...only[0], passed: 2, failed: 1 }, { ...only[1], passed: 4, failed: 2 }]);
    const [browser, ...unit] = ran;
    assert.ok(["--repeat-each=6", "--reporter=json", "--grep=the ball \\(3 s\\) \\+ back", BALL].every((x) => browser!.command.includes(x)), browser!.command.join(" "));
    assert.deepEqual([unit.length, unit[0]!.command], [6, ["node", "--test", UNIT]]);
    assert.ok(ran.every((r) => !("GITHUB_OUTPUT" in r.env) && !("PATCH" in r.env)));
    clock = 0; ran.length = 0;
    assert.equal(repeat({ dir: ".", files: [UNIT], times: 100, timeoutMs: 45, run, now: () => clock })[0]!.passed <= 5, true);
    assert.ok(ran.length <= 5, "it stops when the time is up");
  } finally { delete process.env["GITHUB_OUTPUT"]; delete process.env["PATCH"]; }
  assert.deepEqual([MAIN_TIMES, OWN_TIMES], [50, 10]);
});

test("[J-251#10] a real unit test that fails now and then is seen to", () => {
  const dir = mkdtempSync(join(tmpdir(), "j-251-")), count = join(dir, "count");
  writeFileSync(count, "0");
  writeFileSync(join(dir, "a.test.ts"), `import { readFileSync, writeFileSync } from "node:fs";\nconst n = Number(readFileSync(${JSON.stringify(count)}, "utf8")) + 1;\nwriteFileSync(${JSON.stringify(count)}, String(n));\nif (n === 2) throw new Error("now and then");\n`);
  assert.deepEqual(repeat({ dir, files: ["a.test.ts"], times: 4, timeoutMs: 30_000 }), [{ file: "a.test.ts", title: "", project: "", passed: 3, failed: 1 }]);
});

test("[J-251#11] what a job that ran a product's code says is read as data", () => {
  const good = [{ file: BALL, title: TITLE, project: "phone", passed: 47, failed: 3 }];
  assert.deepEqual(readRepeats(encode(good)), good);
  assert.deepEqual(readNames(encode(good)), [{ file: BALL, title: TITLE, project: "phone" }]);
  for (const bad of [undefined, "", "!", encode({}), encode([{ ...good[0], file: "tests/J-5/../../src/a.test.ts" }]), encode([{ ...good[0], title: "a\nresume=x" }]), encode([{ ...good[0], passed: -1 }]), encode([{ ...good[0], failed: 0.5 }]), encode([null])]) assert.equal(readRepeats(bad), undefined, String(bad));
  assert.throws(() => readNames(encode([{ file: "/etc/passwd", title: "", project: "" }])));
});

const fact = (o: Partial<AttemptFact> = {}): AttemptFact => ({ base: "b", changed: [], diff: "", unitFiles: [], tests: [{ file: BALL, title: TITLE, project: "phone", message: "m" }], ...o });
test("[J-251#12] only when every failure is known, and is another job's test, does the gate look again", () => {
  assert.deepEqual(othersTests(fact({ unitFiles: [UNIT] }), "J-1"), [{ file: BALL, title: TITLE, project: "phone" }, { file: UNIT, title: "", project: "" }]);
  const many = Array.from({ length: 10 }, (_, i) => ({ file: BALL, title: `t${i}`, project: "phone", message: "" }));
  for (const f of [undefined, fact({ typecheck: "src/a.ts(1,1): error" }), fact({ unreadable: ["test report: gone"] }), fact({ tests: [] }), fact({ tests: many }), fact({ unitFiles: ["tests/../x.test.ts"] })]) assert.deepEqual(othersTests(f, "J-1"), [], JSON.stringify(f));
  assert.deepEqual(othersTests(fact(), "J-5"), []);
  const [name] = othersTests(fact(), "J-1");
  assert.equal(atRandomOnMain([], []), undefined);
  assert.equal(atRandomOnMain([name!], [{ ...name!, passed: 47, failed: 3 }])!.length, 1);
  assert.deepEqual(ownAtRandom("J-5", [{ ...name!, passed: 9, failed: 1 }, { ...name!, title: "x", passed: 0, failed: 10 }]).map((r) => r.title), [TITLE], "one that always fails is the code's");
  assert.deepEqual(ownAtRandom("J-1", [{ ...name!, passed: 9, failed: 1 }]), [], "another job's test is not its own");
});

test("[J-251#13] a test that failed at random may be mended under ADR-0041, and each test is one follow-up", async () => {
  const s = new MemoryGraphStore();
  await s.addNode({ id: "J-5", graph: "prd", kind: "job", title: "Ball" });
  const facts = async () => (await testChangeFacts(s, { prds: [], requiredChecks: ["integration"], now: new Date("2026-12-30T12:00:00Z") })).flaky;
  assert.equal((await facts()).has(BALL), false);
  const one = { file: BALL, title: TITLE, project: "phone", commit: "a".repeat(40), passed: 47, failed: 3, job: "J-20", pr: "https://github.com/acme/game/pull/1", runLink: "https://github.com/acme/factory/actions/runs/1", at: "2026-12-30T10:00:00.000Z" };
  await recordRandomFailure(s, one);
  await recordRandomFailure(s, { ...one, project: "desktop", at: "2026-12-30T11:00:00.000Z" });
  assert.equal((await facts()).has(BALL), true);
  const [f, ...more] = await followUps(s);
  assert.deepEqual([f!.rule, f!.triggers.length, more.length], ["fails-at-random", 2, 0]);
  assert.match(f!.evidence[0]!.text, /passed 47 times and failed 3 on main at aaaaaaa, after it refused J-20's code/);
  for (const bad of [{ failed: 0 }, { passed: 0 }, { commit: "main" }, { file: "src/a.ts" }]) await assert.rejects(recordRandomFailure(s, { ...one, ...bad }));
});

test("[J-251#14] tests refused after they were accepted are held no more, until others are accepted; the job is not reviewed again for it", async () => {
  const s = new MemoryGraphStore();
  await s.addNode({ id: "J-1", graph: "prd", kind: "job", title: "Ball" });
  const at = (h: number) => new Date(Date.UTC(2026, 11, 30, h));
  const accept = (h: number, commit: string) => recordDelivery(s, { stage: "tests", job: "J-1", pr: `https://github.com/acme/game/pull/${h}`, mergedAt: at(h), held: { commit: commit.repeat(40), sha256: commit.repeat(64) } });
  const held = async () => (await heldTests(s)).get("J-1")?.commit[0];
  const asAgent = async () => (await heldIn(new Map([["nodes.jsonl", (await s.listNodes({ graph: "exploration" })).map((node) => JSON.stringify({ op: "node", node }) + "\n").join("")]])))[0]?.commit[0];
  await recordRefusedAttempt(s, { job: "J-1", reason: "check_failed", detail: "type", at: at(1), stage: "tests" });
  await accept(2, "b");
  await recordRefusedAttempt(s, { job: "J-1", reason: "check_failed", detail: "code", at: at(3) });
  assert.deepEqual([await held(), await asAgent()], ["b", "b"], "code that was refused changes nothing about its tests");
  await recordRefusedAttempt(s, { job: "J-1", reason: "check_failed", detail: "random", at: at(4), stage: "tests" });
  assert.deepEqual([await held(), await asAgent()], [undefined, undefined], "the gate and the agents see the same");
  assert.equal((await reviewHolds(s, ["J-1"], new Set())).held.get("J-1"), "tested");
  await accept(5, "c");
  assert.deepEqual([await held(), await asAgent()], ["c", "c"]);
});

test("[J-251#15] a product's code runs only where there is no credential, and the gate merges after it", () => {
  const text = readFileSync(new URL("../../.github/workflows/build-job.yml", import.meta.url), "utf8");
  assert.deepEqual(checkWorkflowText("build-job.yml", text), []);
  const job = (name: string) => { const rest = text.slice(text.indexOf(`\n  ${name}:\n`) + 1), next = rest.slice(1).search(/\n  [a-z-]+:\n/); return rest.slice(0, next + 1); };
  for (const name of ["own-tests", "main-tests"]) {
    assert.match(job(name), /\n    permissions:\n      contents: read\n    outputs:/);
    assert.doesNotMatch(job(name), /environment:|id-token|AWS_|GATE_/, name);
    assert.match(job(name), /npm ci --ignore-scripts/);
    assert.match(job(name), /continue-on-error: true/);
  }
  assert.match(job("own-tests"), /needs: implementation\n/, "beside the checks, not after them");
  assert.match(job("own-tests"), /repeat-cli\.ts own product/);
  assert.match(job("main-tests"), /needs\.merge-implementation\.outputs\.suspects != ''[\s\S]*repeat-cli\.ts main product/);
  assert.match(job("merge-implementation"), /FIRST: "yes"/);
  const last = job("finish-implementation");
  assert.match(last, /needs: \[implementation, merge-implementation, own-tests, main-tests\]\n/);
  assert.match(last, /environment: factory-gate/);
  assert.doesNotMatch(last + job("merge-implementation"), /npm ci|playwright|path: product/);
  for (const name of ["RESUME", "SUSPECTS", "SUSPECTS_AT", "OWN_TESTS", "MAIN_TESTS"]) assert.match(last, new RegExp(`\\n      ${name}: \\$\\{\\{ needs\\.`));
});
