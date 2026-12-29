// J-240 (ADR-0027, ADR-0005): a job's tests are not accepted when their own file cannot pass the type check, since the code
// may not change them and could never pass. The failure that led to it: the tests accepted for Pong's J-18
// (https://github.com/tjgionet/minimum-viable-factory/actions/runs/52528328518, https://github.com/tjgionet/pong/pull/82).
//   src/gate/tests-type-check.ts   ownErrors(typecheckText, files): the errors in the files that no code could mend
//   src/gate/job-writer.ts         jobWriter({ whole, readTypecheck }): tests wait for the type check; its own errors refuse them
//   src/store/attempts.ts          recordRefusedAttempt({ ..., stage: "tests" }), refusedTests(store, job)
//   src/build-job/build-job.ts     the next test writer's brief says why the last tests were refused
// No network: GitHub and the model are faked. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { JobPatch } from "../../src/build-job/job-patch.ts";
import { proposeStage } from "../../src/build-job/build-job.ts";
import { JOB_WRITER_REFUSALS, jobWriter } from "../../src/gate/job-writer.ts";
import { ownErrors } from "../../src/gate/tests-type-check.ts";
import { recordRefusedAttempt, refusedTests } from "../../src/store/attempts.ts";
import { MemoryGraphStore } from "../../src/store/memory.ts";
import { CODE_FILES, scripted, snapshot, stage, TEST_FILES, write } from "../J-113/fixture.ts";
import { TEST_CHECK, TYPECHECK_CHECK } from "../J-106/records-fake.ts";
import { BASE, J1_FILE, PRODUCT, product, TESTS_TEXT } from "../J-219/fake.ts";

const PONG = "tests/J-18/timing.spec.ts(1256,29): error TS2349: This expression is not callable.\n  Type 'never' has no call signatures.";
const SPEC = { path: "tests/J-18/timing.spec.ts", content: "import { test } from '@playwright/test';\n" };

test("an error in a test that loads no code of the product is its own", () => {
  assert.deepEqual(ownErrors(PONG, [SPEC]), ["tests/J-18/timing.spec.ts(1256,29): error TS2349: This expression is not callable."]);
  assert.deepEqual(ownErrors(PONG, [{ ...SPEC, path: "tests/J-18/other.spec.ts" }]), [], "one in another file is not");
  assert.deepEqual(ownErrors("npm error code E404\n", [SPEC]), []);
});

test("an error that the missing code may cause is not", () => {
  const at = (path: string, code: string) => `${path}(3,1): error ${code}: words.`;
  assert.deepEqual(ownErrors(at(SPEC.path, "TS2307"), [SPEC]), [], "a module that is not there yet");
  const loads = { path: SPEC.path, content: "import { deal } from '../../src/deal.ts';\n" };
  assert.deepEqual(ownErrors(at(SPEC.path, "TS2305"), [loads]), [], "a name the code does not export yet");
  const lazily = { path: SPEC.path, content: "const { deal } = await import(\"../../src/deal.ts\");\n" };
  assert.deepEqual(ownErrors(at(SPEC.path, "TS2339"), [lazily]), []);
  const helper = { path: "tests/J-18/helper.ts", content: "import type { Card } from '../../src/deal.ts';\n" }, through = { path: SPEC.path, content: "import { card } from './helper.ts';\n" };
  assert.deepEqual(ownErrors(at(SPEC.path, "TS2339"), [through, helper]), [], "nor through a helper of its own");
  assert.equal(ownErrors(at(SPEC.path, "TS2339"), [through, { ...helper, content: "export const card = 1;\n" }]).length, 1);
});

const TESTS: JobPatch = { repository: PRODUCT, job: "J-1", stage: "tests", baseSha: BASE, title: "J-1: tests", files: [{ path: J1_FILE, content: TESTS_TEXT }] };
const LINK = "https://github.com/acme/game/actions/runs/1/job/2";
async function gate(report: { ok: true; text: string } | { ok: false; detail: string }) {
  const p = product(), read: string[] = [];
  const w = jobWriter({ ...p.app, whole: { updated: async () => {}, wait: async () => {} }, readTypecheck: async (link) => { read.push(link); return report; } });
  const pr = await w.apply(TESTS);
  return { p, read, merge: () => w.merge(pr, TESTS), check: (o: object) => { p.checks[p.tip(1)] = [TEST_CHECK({ conclusion: "failure" }), { ...TYPECHECK_CHECK(o), html_url: LINK } as any]; } };
}

test("the gate waits for the type check of a job's tests, and accepts them when it passes", async () => {
  const g = await gate({ ok: true, text: "" });
  assert.equal((await g.merge()).status, "pending", "its checks have not begun");
  g.check({ status: "in_progress", conclusion: null });
  assert.equal((await g.merge()).status, "pending");
  g.check({});
  assert.equal((await g.merge()).status, "merged");
  assert.deepEqual(g.read, []);
});

test("tests whose own file fails the type check are refused with the error", async () => {
  const g = await gate({ ok: true, text: `${J1_FILE}(2,5): error TS2349: This expression is not callable.\n` });
  g.check({ conclusion: "failure" });
  const r = await g.merge() as { status: string; reason?: string; detail?: string };
  assert.deepEqual([r.status, r.reason], ["refused", JOB_WRITER_REFUSALS.checkFailed]);
  assert.match(r.detail!, /type check/);
  assert.match(r.detail!, /scaffold\.test\.ts\(2,5\): error TS2349/);
  assert.deepEqual(g.read, [LINK]);
});

test("tests that only wait for the code are accepted, and so are ones whose report cannot be read", async () => {
  const missing = await gate({ ok: true, text: `${J1_FILE}(1,1): error TS2307: Cannot find module '../../src/main.ts'.\n` });
  missing.check({ conclusion: "failure" });
  assert.equal((await missing.merge()).status, "merged");
  const unread = await gate({ ok: false, detail: "expired" });
  unread.check({ conclusion: "failure" });
  assert.equal((await unread.merge()).status, "merged", "the check refuses only on evidence");
});

const refusal = { job: "J-1", reason: "check_failed", detail: `the tests fail the type check: ${J1_FILE}(2,5): error TS2349`, stage: "tests" as const };
test("refused tests are recorded as a try, and a later acceptance ends what is told of them", async () => {
  const s = new MemoryGraphStore();
  await s.addNode({ id: "J-1", graph: "prd", kind: "job", title: "Scaffold" });
  await recordRefusedAttempt(s, { ...refusal, stage: undefined, detail: "code", at: new Date("2026-12-21T09:00:00Z") });
  assert.deepEqual(await refusedTests(s, "J-1"), [], "refused code is another thing");
  await recordRefusedAttempt(s, { ...refusal, at: new Date("2026-12-21T10:00:00Z") });
  assert.deepEqual((await refusedTests(s, "J-1")).map((r) => r.detail), [refusal.detail]);
  await s.addNode({ id: "d", graph: "exploration", kind: "delivery", title: "tests", payload: { job: "J-1", stage: "tests", final: false, pr: "x", mergedAt: "2026-12-21T11:00:00.000Z" } });
  assert.deepEqual(await refusedTests(s, "J-1"), []);
});

test("the next test writer is shown why the last tests were refused, and the coder is not", async () => {
  const node = { op: "node", node: { id: "r1", graph: "exploration", kind: "refused-attempt", title: "refused attempt at J-1", payload: { jobId: "J-1", at: "2026-12-21T10:00:00.000Z", reason: refusal.reason, detail: refusal.detail, stage: "tests" } } };
  const prompt = async (of: "tests" | "implementation") => {
    const m = scripted([write(of === "tests" ? TEST_FILES : CODE_FILES)]), snap = snapshot({}, { ownTests: of === "implementation" });
    const records = snap.records;
    await proposeStage(stage({ stage: of, model: m.fn, snap: { ...snap, records: (f: string) => (f === "nodes.jsonl" ? `${records?.(f) ?? ""}${JSON.stringify(node)}\n` : records?.(f)) } as any }));
    return JSON.stringify(m.requests[0]);
  };
  const told = await prompt("tests");
  assert.match(told, /The last tests written for this job were refused/);
  assert.match(told, /error TS2349/);
  assert.doesNotMatch(await prompt("implementation"), /TS2349/);
});

test("the gate's program reads the type check of tests, and records and closes the ones it refuses", () => {
  const cli = readFileSync(new URL("../../src/gate/job-apply-cli.ts", import.meta.url), "utf8");
  assert.match(cli, /readTypecheck:/);
  assert.match(cli, /stage: "tests"/);
});
