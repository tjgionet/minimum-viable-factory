// J-117 (PRD-001, ADR-0035 point 1): a refused attempt's fact, computed by code from CI's own report and the patch.
// Contract: src/gate/attempt-fact.ts
//   FACT_CAPS = { diffChars: 8000, tests: 10, messageChars: 600, typecheckChars: 2000 }
//   attemptFact({ base, files: { path, before?, after }[], test?, typecheck? }) -> AttemptFact
//     test and typecheck are what reading that check's report gave: { ok: true, files } or { ok: false, detail }; one
//     left out is a check that passed. The test report's files are "playwright.json" and "unit.txt"; the type check's
//     is "typecheck.txt".
//   AttemptFact = { base, changed: string[], diff: string, tests: { file, title, project, message }[],
//                   unitFiles: string[], typecheck?: string, unreadable?: string[] }
//     changed: the patch's paths, sorted. diff: for each changed file, a "--- <path>" line (" (new)" after a file the
//       base did not have), then the lines between the common start and end of before and after: "-<line>" for each
//       removed line, then "+<line>" for each added one. At most diffChars characters: a longer diff is cut and ends
//       with "… (cut)".
//     tests: each Playwright test whose status is "unexpected", in report order, at most `tests`: file as
//       "tests/<path>", title as its describe titles and its own joined with " › " (the file's own suite is not a
//       describe), project as its projectName, message as its last result's error message (or first errors entry),
//       terminal colour codes removed, at most messageChars characters.
//     unitFiles: each "fail <path>" line of unit.txt. typecheck: the first typecheckChars characters of typecheck.txt,
//       given only when the type check failed. unreadable: "<check> report: <detail>" for each report not read.
// Pure: no network. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { attemptFact, FACT_CAPS } from "../../src/gate/attempt-fact.ts";

const ESC = "\u001b";
const TITLE = "after game ends a new game restores uniform empty-cell appearance";
const MESSAGE = `${ESC}[31mError: expect(received).toBe(expected) // Object.is equality${ESC}[39m\n\nExpected: ${ESC}[32m"rgb(255, 255, 255)"${ESC}[39m\nReceived: ${ESC}[31m"rgb(232, 232, 232)"${ESC}[39m`;
const CLEAN = 'Error: expect(received).toBe(expected) // Object.is equality\n\nExpected: "rgb(255, 255, 255)"\nReceived: "rgb(232, 232, 232)"';

const failed = (projectName: string, message = MESSAGE) =>
  ({ projectName, status: "unexpected", results: [{ status: "failed", error: { message: "first try" } }, { status: "failed", error: { message } }] });
const passed = (projectName: string) => ({ projectName, status: "expected", results: [{ status: "passed" }] });
function report(specs: unknown[]) {
  return JSON.stringify({ suites: [{ title: "J-17/no-tap-residue.spec.ts", file: "J-17/no-tap-residue.spec.ts", specs: [], suites: [
    { title: "J-17 – No residual tap", file: "J-17/no-tap-residue.spec.ts", specs },
  ] }] });
}
const CSS_BEFORE = ".a {}\n.cell {\n  color: red;\n}\n.cell:hover {\n  background-color: #e8e8e8;\n}\n.z {}\n";
const CSS_AFTER = ".a {}\n.cell {\n  color: red;\n  -webkit-tap-highlight-color: transparent;\n}\n.cell:hover {\n  background-color: #e8e8e8;\n}\n.z {}\n";

test("the caps are the ADR's", () => {
  assert.deepEqual(FACT_CAPS, { diffChars: 8000, tests: 10, messageChars: 600, typecheckChars: 2000 });
});

test("a failing Playwright test is recorded with its file, title, project and its last error, colour codes removed", () => {
  const fact = attemptFact({
    base: "b".repeat(40),
    files: [{ path: "src/style.css", before: CSS_BEFORE, after: CSS_AFTER }],
    test: { ok: true, files: { "playwright.json": report([
      { title: "all empty cells share the same background", file: "J-17/no-tap-residue.spec.ts", tests: [passed("phone"), passed("desktop")] },
      { title: TITLE, file: "J-17/no-tap-residue.spec.ts", tests: [failed("phone"), failed("desktop")] },
    ]), "unit.txt": "pass tests/J-1/scaffold.test.ts\n" } },
  });
  assert.equal(fact.base, "b".repeat(40));
  assert.deepEqual(fact.changed, ["src/style.css"]);
  assert.deepEqual(fact.tests, [
    { file: "tests/J-17/no-tap-residue.spec.ts", title: `J-17 – No residual tap › ${TITLE}`, project: "phone", message: CLEAN },
    { file: "tests/J-17/no-tap-residue.spec.ts", title: `J-17 – No residual tap › ${TITLE}`, project: "desktop", message: CLEAN },
  ]);
  assert.deepEqual(fact.unitFiles, []);
  assert.equal(fact.typecheck, undefined, "the type check passed");
  assert.equal(fact.unreadable, undefined);
});

test("the diff shows the lines between the common start and end, removed then added", () => {
  const fact = attemptFact({
    base: "b".repeat(40),
    files: [
      { path: "src/style.css", before: CSS_BEFORE, after: CSS_AFTER },
      { path: "src/a.ts", before: "one\ntwo\nthree\n", after: "one\nTWO\n2b\nthree\n" },
      { path: "src/new.ts", after: "export const n = 1;\n" },
    ],
  });
  assert.deepEqual(fact.changed, ["src/a.ts", "src/new.ts", "src/style.css"]);
  assert.equal(fact.diff, [
    "--- src/a.ts", "-two", "+TWO", "+2b",
    "--- src/new.ts (new)", "+export const n = 1;",
    "--- src/style.css", "+  -webkit-tap-highlight-color: transparent;",
  ].join("\n"));
  assert.deepEqual(fact.tests, []);
});

test("the diff is cut at diffChars", () => {
  const after = Array.from({ length: 2000 }, (_, i) => `line ${i} of a long file`).join("\n");
  const fact = attemptFact({ base: "b".repeat(40), files: [{ path: "src/big.ts", after }] });
  assert.ok(fact.diff.length <= FACT_CAPS.diffChars, String(fact.diff.length));
  assert.ok(fact.diff.endsWith("… (cut)"));
  assert.ok(fact.diff.startsWith("--- src/big.ts (new)\n+line 0 of a long file\n"));
});

test("at most ten failing tests, each message at most 600 characters", () => {
  const specs = Array.from({ length: 8 }, (_, i) => ({ title: `t${i}`, file: "J-17/no-tap-residue.spec.ts", tests: [failed("phone", "x".repeat(5000)), failed("desktop")] }));
  const fact = attemptFact({ base: "b".repeat(40), files: [], test: { ok: true, files: { "playwright.json": report(specs) } } });
  assert.equal(fact.tests.length, FACT_CAPS.tests);
  assert.equal(fact.tests[0]!.message.length, FACT_CAPS.messageChars);
  assert.deepEqual(fact.tests.map((t) => `${t.title.split(" › ").at(-1)} ${t.project}`).slice(0, 3), ["t0 phone", "t0 desktop", "t1 phone"]);
});

test("a message is taken from errors when the last result has no error", () => {
  const spec = { title: "t", file: "J-17/no-tap-residue.spec.ts", tests: [{ projectName: "phone", status: "unexpected", results: [{ status: "timedOut", errors: [{ message: "Test timeout of 30000ms exceeded." }] }] }] };
  const fact = attemptFact({ base: "b".repeat(40), files: [], test: { ok: true, files: { "playwright.json": report([spec]) } } });
  assert.equal(fact.tests[0]!.message, "Test timeout of 30000ms exceeded.");
});

test("failing unit test files and a failed type check are recorded; the type check is capped", () => {
  const typecheck = "src/main.ts(3,7): error TS2322: Type 'string' is not assignable to type 'number'.\n" + "y".repeat(5000);
  const fact = attemptFact({
    base: "b".repeat(40), files: [],
    test: { ok: true, files: { "unit.txt": "pass tests/J-1/scaffold.test.ts\nfail tests/J-7/rules.test.ts\nfail tests/J-8/x.test.ts\n" } },
    typecheck: { ok: true, files: { "typecheck.txt": typecheck } },
  });
  assert.deepEqual(fact.unitFiles, ["tests/J-7/rules.test.ts", "tests/J-8/x.test.ts"]);
  assert.equal(fact.typecheck, typecheck.slice(0, FACT_CAPS.typecheckChars));
});

test("a report that could not be read is said, and the rest is still recorded", () => {
  const fact = attemptFact({
    base: "b".repeat(40), files: [{ path: "src/a.ts", after: "a\n" }],
    test: { ok: false, detail: "not_found: no artifact named test-report" },
    typecheck: { ok: false, detail: "forbidden: 403" },
  });
  assert.deepEqual(fact.unreadable, ["test report: not_found: no artifact named test-report", "typecheck report: forbidden: 403"]);
  assert.deepEqual(fact.tests, []);
  assert.equal(fact.diff, "--- src/a.ts (new)\n+a");
});

test("a bad Playwright report gives no tests, and is said", () => {
  const fact = attemptFact({ base: "b".repeat(40), files: [], test: { ok: true, files: { "playwright.json": "{not json" } } });
  assert.deepEqual(fact.tests, []);
  assert.deepEqual(fact.unreadable, ["test report: playwright.json is not JSON"]);
});
