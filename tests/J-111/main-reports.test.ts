// J-111 (ADR-0032): every change to a product's main re-proves every job, per test file. This part is pure: it reads
// the product CI's per-file reports and turns one run on main into evidence for every job's test files.
//   src/gate/main-reports.ts
//     unitResults(text) -> Map<path, passed>: test-report/unit.txt, one line per file, "pass <path>" or "fail <path>"
//       (tictactoe#69); any other line is ignored
//     browserResults(json) -> Map<path, passed>: Playwright's JSON report (test-report/playwright.json). Each suite's
//       file is relative to config.rootDir (the product's tests/ folder), so "J-7/welcome.spec.ts" is
//       "tests/J-7/welcome.spec.ts". A file passes when every test in it, in nested suites too, has status
//       "expected", "skipped" or "flaky"; one "unexpected" fails it. Unreadable JSON is an empty map.
//     typeErrorFiles(text) -> Set<path>: the compiler's output (test-report/typecheck.txt), lines "<path>(l,c): error TS…"
//     mainEvidence({ jobs, testFiles, commit, test?, typecheck? }) -> Evidence[]
//       jobs: [{ id, anchors }]; testFiles: every test file on main; commit: main's head
//       test: { passed, link, at, unit?, browser? } from the check named "test"; typecheck: { passed, link, at, errors? }
//       One "integration" record (from test) and one "type_check" record (from typecheck) for every test file under
//       tests/<job>/ of a job in jobs, against commit, with the check's link and time. Files of unknown jobs are skipped.
//       integration: the check passed -> passed; else the file's result in its report (.spec.ts: browser, .test.ts:
//         unit); no report, or the file missing from it -> failed (never a false pass).
//       type_check: the check passed -> passed; else with errors: a test file fails if it has an error, or if any
//         source file with an error is under one of its job's anchors; an error in a file no job's anchors cover fails
//         every file; no errors list -> every file fails.
//       No check given -> no records of its type.
// No network calls. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { browserResults, mainEvidence, typeErrorFiles, unitResults } from "../../src/gate/main-reports.ts";

const COMMIT = "a".repeat(40);
const T_LINK = "https://github.com/tjgionet/tictactoe/actions/runs/1/job/11";
const C_LINK = "https://github.com/tjgionet/tictactoe/actions/runs/1/job/12";
const AT = new Date("2026-12-21T13:00:00Z");
const JOBS = [
  { id: "J-1", anchors: ["index.html", "src/"] },
  { id: "J-5", anchors: ["src/"] },
  { id: "J-7", anchors: ["src/", "index.html"] },
  { id: "J-20", anchors: ["docs/"] },
];
const FILES = ["tests/J-1/scaffold.test.ts", "tests/J-5/gameLogic.test.ts", "tests/J-5/result.spec.ts", "tests/J-7/welcome.spec.ts", "tests/J-20/docs.test.ts", "tests/J-99/orphan.spec.ts"];

function pw(files: Record<string, string[]>) {
  return JSON.stringify({
    config: { rootDir: "/home/runner/work/tictactoe/tictactoe/tests" },
    suites: Object.entries(files).map(([file, statuses]) => ({
      title: file, file,
      specs: [],
      suites: [{ title: "describe", file, specs: statuses.map((status, i) => ({ title: `t${i}`, file, tests: [{ projectName: "phone", status }] })), suites: [] }],
    })),
  });
}
const by = (evs: ReturnType<typeof mainEvidence>, type: string) =>
  Object.fromEntries(evs.filter((e) => e.checkType === type).map((e) => [e.testNode, e.passed]));

test("the three reports are read per file", () => {
  assert.deepEqual([...unitResults("pass tests/J-1/scaffold.test.ts\nfail tests/J-5/gameLogic.test.ts\nnoise\n")],
    [["tests/J-1/scaffold.test.ts", true], ["tests/J-5/gameLogic.test.ts", false]]);
  const b = browserResults(pw({ "J-5/result.spec.ts": ["expected", "unexpected"], "J-7/welcome.spec.ts": ["expected", "flaky", "skipped"] }));
  assert.equal(b.get("tests/J-5/result.spec.ts"), false);
  assert.equal(b.get("tests/J-7/welcome.spec.ts"), true);
  assert.equal(browserResults("not json").size, 0);
  assert.deepEqual([...typeErrorFiles("tests/J-12/a.spec.ts(405,5): error TS2322: Type …\n  Type 'Timeout' …\nsrc/main.ts(3,1): error TS2531: Object is possibly 'null'.\n")].sort(),
    ["src/main.ts", "tests/J-12/a.spec.ts"]);
});

test("a passing run proves every job's test files, and only known jobs' files", () => {
  const evs = mainEvidence({ jobs: JOBS, testFiles: FILES, commit: COMMIT, test: { passed: true, link: T_LINK, at: AT }, typecheck: { passed: true, link: C_LINK, at: AT } });
  assert.equal(evs.length, 10, "5 files of known jobs, 2 check types");
  assert.ok(evs.every((e) => e.passed && e.commit === COMMIT && e.runAt.getTime() === AT.getTime()));
  assert.ok(evs.filter((e) => e.checkType === "integration").every((e) => e.runLink === T_LINK));
  assert.ok(evs.filter((e) => e.checkType === "type_check").every((e) => e.runLink === C_LINK));
  assert.ok(!evs.some((e) => e.testNode.includes("J-99")));
});

test("a failing test run fails only the files its reports name as failing, and fails what it cannot read", () => {
  const unit = unitResults("pass tests/J-1/scaffold.test.ts\npass tests/J-5/gameLogic.test.ts\n");
  const browser = browserResults(pw({ "J-5/result.spec.ts": ["unexpected"] }));
  let evs = mainEvidence({ jobs: JOBS, testFiles: FILES, commit: COMMIT, test: { passed: false, link: T_LINK, at: AT, unit, browser } });
  assert.deepEqual(by(evs, "integration"), {
    "tests/J-1/scaffold.test.ts": true, "tests/J-5/gameLogic.test.ts": true, "tests/J-5/result.spec.ts": false,
    "tests/J-7/welcome.spec.ts": false, "tests/J-20/docs.test.ts": false,
  }, "J-7's spec and J-20's test are missing from the reports of a failed run, so they fail");
  assert.equal(by(evs, "type_check")["tests/J-1/scaffold.test.ts"], undefined, "no typecheck given, no type_check records");
  evs = mainEvidence({ jobs: JOBS, testFiles: FILES, commit: COMMIT, test: { passed: false, link: T_LINK, at: AT } });
  assert.ok(evs.every((e) => !e.passed), "no reports: every file fails");
});

test("a failing type check fails the files with errors and every job whose anchors cover a source file with one", () => {
  let evs = mainEvidence({ jobs: JOBS, testFiles: FILES, commit: COMMIT, typecheck: { passed: false, link: C_LINK, at: AT, errors: new Set(["tests/J-7/welcome.spec.ts"]) } });
  assert.deepEqual(by(evs, "type_check"), {
    "tests/J-1/scaffold.test.ts": true, "tests/J-5/gameLogic.test.ts": true, "tests/J-5/result.spec.ts": true,
    "tests/J-7/welcome.spec.ts": false, "tests/J-20/docs.test.ts": true,
  });
  evs = mainEvidence({ jobs: JOBS, testFiles: FILES, commit: COMMIT, typecheck: { passed: false, link: C_LINK, at: AT, errors: new Set(["src/main.ts"]) } });
  assert.deepEqual(by(evs, "type_check"), {
    "tests/J-1/scaffold.test.ts": false, "tests/J-5/gameLogic.test.ts": false, "tests/J-5/result.spec.ts": false,
    "tests/J-7/welcome.spec.ts": false, "tests/J-20/docs.test.ts": true,
  }, "J-20 is anchored at docs/, not src/");
  evs = mainEvidence({ jobs: JOBS, testFiles: FILES, commit: COMMIT, typecheck: { passed: false, link: C_LINK, at: AT, errors: new Set(["vite.config.ts"]) } });
  assert.ok(evs.every((e) => !e.passed), "an error no job's anchors cover fails every file");
  const fileJobs = [...JOBS, { id: "J-21", anchors: ["src/main.ts"] }];
  evs = mainEvidence({ jobs: fileJobs, testFiles: [...FILES, "tests/J-21/main.test.ts"], commit: COMMIT, typecheck: { passed: false, link: C_LINK, at: AT, errors: new Set(["src/main.tsx"]) } });
  assert.equal(by(evs, "type_check")["tests/J-21/main.test.ts"], true, "an anchor naming one file covers that file only");
  assert.equal(by(evs, "type_check")["tests/J-5/gameLogic.test.ts"], false);
  evs = mainEvidence({ jobs: JOBS, testFiles: FILES, commit: COMMIT, typecheck: { passed: false, link: C_LINK, at: AT } });
  assert.ok(evs.every((e) => !e.passed), "no errors list: every file fails");
});
