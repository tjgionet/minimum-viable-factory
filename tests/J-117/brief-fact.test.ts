// J-117 (PRD-001, ADR-0035 points 2 to 4): the implementer's brief shows its job's latest refused attempt.
// Contract: src/build-job/build-job.ts proposeStage. For the implementation stage, the latest refused attempt at the
//   job since the owner's last send-back (src/store/attempts.ts refusedAttempts, from the snapshot's records), when it
//   has a fact, is an item of the prompt right after the job's brief, marked like every other item, labelled
//   "Your previous attempt at this job was refused". It shows each failing test (file, project, title, message), each
//   failing unit test file, the type check's output, each unreadable report, and the diff. Earlier attempts' facts are
//   not shown. The tests stage never shows one.
//   IMPLEMENTER_INSTRUCTIONS has the general rule "When a previous attempt is shown, find the cause of each failure in
//   it before writing; do not propose the same change again." TEST_WRITER_INSTRUCTIONS does not.
// No network: GitHub and the model are faked. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { proposeStage, IMPLEMENTER_INSTRUCTIONS, TEST_WRITER_INSTRUCTIONS } from "../../src/build-job/build-job.ts";
import { attemptRecords } from "../../src/gate/attempt-records.ts";
import { challengeRecords } from "../../src/gate/challenge-records.ts";
import { attemptFact } from "../../src/gate/attempt-fact.ts";
import { appOptions, FACTORY, github, PRODUCT, reader } from "../J-106/records-fake.ts";
import { CODE_FILES, MARKER, scripted, snapshot, stage, TEST_FILES, write } from "../J-113/fixture.ts";

const RULE = "When a previous attempt is shown, find the cause of each failure in it before writing; do not propose the same change again.";
const HEADING = "Your previous attempt at this job was refused";
const factWith = (n: number) => attemptFact({
  base: "a".repeat(40),
  files: [{ path: "src/main.ts", before: "export const ready = true;\n", after: `export const ready = ${n === 2 ? "false" : "0"}; // ATTEMPT-${n}\n` }],
  test: { ok: true, files: {
    "playwright.json": JSON.stringify({ suites: [{ title: "J-1/a.spec.ts", file: "J-1/a.spec.ts", specs: [{ title: `READY-CHECK-${n}`, file: "J-1/a.spec.ts", tests: [
      { projectName: "phone", status: "unexpected", results: [{ status: "failed", error: { message: `Expected: true\nReceived: MESSAGE-${n}` } }] },
    ] }] }] }),
    "unit.txt": `fail tests/J-1/UNIT-${n}.test.ts\n`,
  } },
  typecheck: n === 2 ? { ok: false, detail: "forbidden: TYPECHECK-UNREADABLE" } : { ok: true, files: { "typecheck.txt": "src/main.ts(1,1): error TS0000: TYPE-ERROR-1\n" } },
});
const refusal = (n: number) => ({ repository: PRODUCT, job: "J-1", reason: "check_failed", detail: `check test ended failure (${n})`, pr: `https://github.com/${PRODUCT}/pull/${70 + n}`, fact: factWith(n) });

async function recordsWith(...ns: number[]) {
  const g = github();
  for (const n of ns) assert.ok((await attemptRecords(appOptions(g)).refused(refusal(n) as any)).ok);
  return g;
}
async function firstPrompt(st: "tests" | "implementation", records: ((f: string) => string | undefined) | undefined) {
  const m = scripted([write(st === "tests" ? TEST_FILES : CODE_FILES)]);
  const snap = { ...snapshot({}, { ownTests: st === "implementation" }), ...(records ? { records } : {}) };
  const r = await proposeStage(stage({ stage: st, snap, model: m.fn }));
  assert.ok(r.ok, JSON.stringify(r).slice(0, 300));
  return m.requests[0]!.prompt;
}

test("the implementer's brief shows the latest refused attempt's failures and diff, marked, after the job's brief", async () => {
  const g = await recordsWith(1, 2);
  const prompt = await firstPrompt("implementation", reader(g.recordsFiles()));
  assert.ok(prompt.includes(HEADING));
  for (const s of ["READY-CHECK-2", "MESSAGE-2", "phone", "tests/J-1/a.spec.ts", "tests/J-1/UNIT-2.test.ts", "TYPECHECK-UNREADABLE", "+export const ready = false; // ATTEMPT-2", "-export const ready = true;"]) {
    assert.ok(prompt.includes(s), s);
  }
  for (const s of ["READY-CHECK-1", "MESSAGE-1", "ATTEMPT-1", "UNIT-1", "TYPE-ERROR-1"]) assert.ok(!prompt.includes(s), `the earlier attempt is not shown: ${s}`);
  const at = prompt.indexOf(HEADING);
  assert.ok(at > prompt.indexOf('"criteria"'), "after the job's brief");
  assert.ok(at < prompt.indexOf("the index:"), "before the index");
  const after = prompt.slice(at);
  const open = after.indexOf(MARKER);
  assert.ok(open !== -1 && open < after.indexOf("MESSAGE-2"), "the fact is inside the marked data");
});

test("after the owner sends the job back, the brief shows no previous attempt", async () => {
  // A send-back is the owner's answer to an escalated job (J-115): three refusals first.
  const g = await recordsWith(1, 1, 1);
  const owner = FACTORY.split("/")[0]!;
  assert.ok((await challengeRecords(appOptions(g)).sendBack({ repository: PRODUCT, job: "J-1", by: owner, reason: "try again" })).ok);
  const prompt = await firstPrompt("implementation", reader(g.recordsFiles()));
  assert.ok(!prompt.includes(HEADING));
  assert.ok(!prompt.includes("MESSAGE-1"));
});

test("a refused attempt with no fact, or no records, adds nothing", async () => {
  const g = github();
  const { fact: _, ...noFact } = refusal(1);
  assert.ok((await attemptRecords(appOptions(g)).refused(noFact as any)).ok);
  assert.ok(!(await firstPrompt("implementation", reader(g.recordsFiles()))).includes(HEADING));
  assert.ok(!(await firstPrompt("implementation", undefined)).includes(HEADING));
});

test("the test writer's brief never shows a previous attempt", async () => {
  const g = await recordsWith(1);
  const prompt = await firstPrompt("tests", reader(g.recordsFiles()));
  assert.ok(!prompt.includes(HEADING));
  assert.ok(!prompt.includes("MESSAGE-1"));
});

test("the implementer's instructions carry the general rule; the test writer's do not", () => {
  assert.ok(IMPLEMENTER_INSTRUCTIONS.includes(RULE));
  assert.ok(!TEST_WRITER_INSTRUCTIONS.includes(RULE));
  assert.ok(!/tictactoe|tic-tac-toe|J-17/i.test(RULE), "the rule names no product (ADR-0029)");
});
