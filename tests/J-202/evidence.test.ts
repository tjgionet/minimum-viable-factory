// J-202: Validators record evidence; reports are not evidence (PRD-002, ADR-0004, ADR-0005, kit SPEC section 6, V1).
// The gate runs each required check as a real process and records what the process did: its exit code, never its
// words. A worker's report and a reviewer's approval are never recorded as passing evidence. Only the gate writes
// evidence.
// Locked once merged: an implementation pull request may not change it (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { MemoryGraphStore } from "../../src/store/memory.ts";
import { provenJobIds } from "../../src/proof/proven.ts";
import { validate, type GateContext, type RequiredCheck } from "../../src/gate/validate.ts";

const NODE = process.execPath;
const JOB = "job-1";
const UNIT = "test-unit";
const REVIEW = "test-review";
const NOW = new Date("2026-06-01T12:00:00Z");

function context(cwd: string = mkdtempSync(join(tmpdir(), "j202-"))): GateContext {
  return { commit: "a".repeat(40), runLink: "https://github.com/tjgionet/minimum-viable-factory/actions/runs/1", cwd, now: () => NOW };
}

async function storeWithJob(): Promise<MemoryGraphStore> {
  const s = new MemoryGraphStore();
  await s.addNode({ id: JOB, graph: "prd", kind: "job", title: "A job" });
  for (const t of [UNIT, REVIEW]) {
    await s.addNode({ id: t, graph: "exploration", kind: "test", title: t });
    await s.addEdge({ src: t, dst: JOB, kind: "proves" });
  }
  return s;
}

function check(...script: string[]): RequiredCheck {
  return { testNode: UNIT, checkType: "integration", argv: [NODE, "-e", script.join(";")] };
}

test("a check that exits 0 is recorded as passing, with its check type, commit, and run link", async () => {
  const s = await storeWithJob();
  const ctx = context();
  await validate(s, { checks: [check("process.exit(0)")] }, ctx);
  const [ev, ...rest] = await s.listEvidence(UNIT);
  assert.equal(rest.length, 0);
  assert.equal(ev?.passed, true);
  assert.equal(ev?.checkType, "integration");
  assert.equal(ev?.commit, ctx.commit);
  assert.equal(ev?.runLink, ctx.runLink);
  assert.deepEqual(ev?.runAt, NOW);
});

test("a check that exits non-zero is recorded as failing, whatever its output says", async () => {
  const s = await storeWithJob();
  await validate(s, { checks: [check("console.log('all tests passed')", "console.log('ok 1 - PASS')", "process.exit(1)")] }, context());
  assert.deepEqual((await s.listEvidence(UNIT)).map((e) => e.passed), [false]);
});

test("a check that cannot start is recorded as failing, not skipped", async () => {
  const s = await storeWithJob();
  const missing: RequiredCheck = { testNode: UNIT, checkType: "integration", argv: [join(tmpdir(), "no-such-command-j202")] };
  await validate(s, { checks: [missing] }, context());
  assert.deepEqual((await s.listEvidence(UNIT)).map((e) => e.passed), [false]);
});

test("a check killed by a signal is recorded as failing", async () => {
  const s = await storeWithJob();
  await validate(s, { checks: [check("process.kill(process.pid, 'SIGKILL')")] }, context());
  assert.deepEqual((await s.listEvidence(UNIT)).map((e) => e.passed), [false]);
});

test("a check that runs past its time limit is stopped and recorded as failing", async () => {
  const s = await storeWithJob();
  const hang: RequiredCheck = { ...check("setInterval(() => {}, 1000)"), timeoutMs: 500 };
  const started = Date.now();
  await validate(s, { checks: [hang] }, context());
  assert.ok(Date.now() - started < 10_000, "the gate did not wait for the hung check");
  assert.deepEqual((await s.listEvidence(UNIT)).map((e) => e.passed), [false]);
});

test("each check is recorded once, in the order given, even when an earlier one fails", async () => {
  const s = await storeWithJob();
  const checks: RequiredCheck[] = [
    { ...check("process.exit(1)"), checkType: "integration" },
    { ...check("process.exit(0)"), checkType: "static" },
  ];
  await validate(s, { checks }, context());
  assert.deepEqual((await s.listEvidence(UNIT)).map((e) => [e.checkType, e.passed]), [["integration", false], ["static", true]]);
});

test("a check runs in the job's working copy", async () => {
  const s = await storeWithJob();
  const cwd = mkdtempSync(join(tmpdir(), "j202-cwd-"));
  writeFileSync(join(cwd, "marker.txt"), "here");
  await validate(s, { checks: [check("process.exit(require('node:fs').existsSync('marker.txt') ? 0 : 1)")] }, context(cwd));
  assert.deepEqual((await s.listEvidence(UNIT)).map((e) => e.passed), [true]);
});

// The gate holds the token that writes (ADR-0004), and a check runs the worker's code: nothing of the gate's
// environment may reach it.
test("a check does not inherit the gate's environment", async () => {
  const s = await storeWithJob();
  process.env["J202_GATE_ONLY"] = "gate-secret";
  try {
    await validate(s, { checks: [check("process.exit(process.env.J202_GATE_ONLY === undefined ? 0 : 1)")] }, context());
  } finally {
    delete process.env["J202_GATE_ONLY"];
  }
  assert.deepEqual((await s.listEvidence(UNIT)).map((e) => e.passed), [true]);
});

// The PRD-002 test for J-202.
test("a worker patch whose summary says all tests pass, while a test fails, leaves the job unproven", async () => {
  const s = await storeWithJob();
  const cwd = mkdtempSync(join(tmpdir(), "j202-worker-"));
  writeFileSync(join(cwd, "job.test.mjs"),
    `import { test } from "node:test"; import assert from "node:assert/strict";\n` +
    `test("the behavior the job needs", () => assert.equal(1 + 1, 3));\n`);
  const worker = { summary: "Implemented the job. All tests pass.", reportedSuccess: true };
  const evidence = await validate(s, {
    worker,
    checks: [{ testNode: UNIT, checkType: "integration", argv: [NODE, "--test", "job.test.mjs"] }],
  }, context(cwd));
  assert.deepEqual(evidence.map((e) => e.passed), [false]);
  assert.ok(evidence.every((e) => !JSON.stringify(e).includes(worker.summary)), "the worker's words are not in the evidence");
  assert.deepEqual(await provenJobIds(s, ["integration"], NOW), []);
});

test("a worker's report alone records no evidence", async () => {
  const s = await storeWithJob();
  const evidence = await validate(s, { checks: [], worker: { summary: "Done. Everything passes.", reportedSuccess: true } }, context());
  assert.deepEqual(evidence, []);
  assert.deepEqual(await s.listEvidence(UNIT), []);
});

test("a reviewer's approval with a challenge records a failing review and opens the challenge", async () => {
  const s = await storeWithJob();
  const verdict = { summary: "LGTM, approved.", challenges: [{ title: "The test asserts a log line, not the stored row" }] };
  await validate(s, { review: { jobId: JOB, testNode: REVIEW, verdict } }, context());
  assert.deepEqual((await s.listEvidence(REVIEW)).map((e) => [e.checkType, e.passed]), [["review", false]]);
  const challenges = await s.listEdges({ kind: "challenges", dst: JOB });
  assert.equal(challenges.length, 1);
  const finding = await s.getNode(challenges[0]!.src);
  assert.equal(finding?.kind, "finding");
  assert.equal(finding?.status, "open");
  assert.equal(finding?.title, verdict.challenges[0]!.title);
});

test("a review passes only when the reviewer raised no challenge", async () => {
  const s = await storeWithJob();
  await validate(s, { review: { jobId: JOB, testNode: REVIEW, verdict: { summary: "No issues found.", challenges: [] } } }, context());
  assert.deepEqual((await s.listEvidence(REVIEW)).map((e) => e.passed), [true]);
  assert.deepEqual(await s.listEdges({ kind: "challenges", dst: JOB }), []);
});

test("a review verdict the gate cannot read is recorded as failing", async () => {
  for (const verdict of [undefined, "approved", { approved: true }, { challenges: "none" }, { challenges: [{ detail: "no title" }] }]) {
    const s = await storeWithJob();
    await validate(s, { review: { jobId: JOB, testNode: REVIEW, verdict } }, context());
    assert.deepEqual((await s.listEvidence(REVIEW)).map((e) => e.passed), [false], JSON.stringify(verdict));
  }
});

test("passing checks and a clean review prove the job; the worker's report changes nothing either way", async () => {
  for (const reportedSuccess of [true, false]) {
    const s = await storeWithJob();
    await validate(s, {
      worker: { summary: reportedSuccess ? "Done." : "I could not get this to work.", reportedSuccess },
      checks: [check("process.exit(0)")],
      review: { jobId: JOB, testNode: REVIEW, verdict: { summary: "Fine.", challenges: [] } },
    }, context());
    assert.deepEqual(await provenJobIds(s, ["integration", "review"], NOW), [JOB]);
  }
});

const ROOT = new URL("../../", import.meta.url).pathname;
const WRITERS = ["src/gate/", "src/store/"];

function sourceFiles(dir: string): string[] {
  return readdirSync(join(ROOT, dir), { withFileTypes: true, recursive: true })
    .filter((e) => e.isFile() && e.name.endsWith(".ts"))
    .map((e) => relative(ROOT, join(e.parentPath, e.name)));
}

test("only the gate writes evidence: no code outside src/gate/ and src/store/ calls recordEvidence", () => {
  const offenders = [...sourceFiles("src"), ...sourceFiles("infra")]
    .filter((f) => !WRITERS.some((w) => f.startsWith(w)))
    .filter((f) => /\brecordEvidence\s*\(/.test(readFileSync(join(ROOT, f), "utf8")));
  assert.deepEqual(offenders, []);
});
