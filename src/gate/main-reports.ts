// J-111 (ADR-0032): one CI run on a product's main, read per test file, becomes evidence for every job's test files.
// Pure: the gate reads the run and its reports (src/gate/job-evidence.ts recordMain) and hands them here. A failed
// check is never read as a pass: a file its report does not name, or a check with no readable report, fails.
// Tests: tests/J-111/main-reports.test.ts.
import type { Evidence } from "../store/graph-store.ts";
import { TEST_FILE } from "../build-job/job-patch.ts";

const TEST_PATH = /^tests\/(J-[0-9]{1,6})\//;
const PASSING = new Set(["expected", "skipped", "flaky"]);

/** test-report/unit.txt: one line per file, "pass <path>" or "fail <path>". */
export function unitResults(text: string): Map<string, boolean> {
  const out = new Map<string, boolean>();
  for (const line of text.split("\n")) {
    const m = /^(pass|fail) (tests\/\S+)$/.exec(line.trim());
    if (m) out.set(m[2]!, (out.get(m[2]!) ?? true) && m[1] === "pass");
  }
  return out;
}

/** Playwright's JSON report: a file passes when none of its tests, in nested suites too, is "unexpected". */
export function browserResults(json: string): Map<string, boolean> {
  const out = new Map<string, boolean>();
  let report: { suites?: unknown };
  try {
    report = JSON.parse(json) as { suites?: unknown };
  } catch {
    return out;
  }
  const path = (file: string) => (file.startsWith("tests/") ? file : `tests/${file}`);
  type Suite = { file?: unknown; specs?: { file?: unknown; tests?: { status?: unknown }[] }[]; suites?: Suite[] };
  const walk = (suite: Suite, file: string | undefined) => {
    const here = typeof suite.file === "string" ? path(suite.file) : file;
    for (const spec of Array.isArray(suite.specs) ? suite.specs : []) {
      const f = typeof spec.file === "string" ? path(spec.file) : here;
      if (f === undefined) continue;
      const ok = (Array.isArray(spec.tests) ? spec.tests : []).every((t) => PASSING.has(String(t.status)));
      out.set(f, (out.get(f) ?? true) && ok);
    }
    for (const child of Array.isArray(suite.suites) ? suite.suites : []) walk(child, here);
  };
  for (const s of Array.isArray(report.suites) ? (report.suites as Suite[]) : []) walk(s, undefined);
  return out;
}

/** J-134: Playwright's JSON report per test: a test passes when none of its runs (one per project) is "unexpected". */
export function browserTestResults(json: string): Map<string, Map<string, boolean>> {
  const out = new Map<string, Map<string, boolean>>();
  let report: { suites?: unknown };
  try {
    report = JSON.parse(json) as { suites?: unknown };
  } catch {
    return out;
  }
  const path = (file: string) => (file.startsWith("tests/") ? file : `tests/${file}`);
  type Suite = { file?: unknown; specs?: { title?: unknown; file?: unknown; tests?: { status?: unknown }[] }[]; suites?: Suite[] };
  const walk = (suite: Suite, file: string | undefined) => {
    const here = typeof suite.file === "string" ? path(suite.file) : file;
    for (const spec of Array.isArray(suite.specs) ? suite.specs : []) {
      const f = typeof spec.file === "string" ? path(spec.file) : here;
      if (f === undefined || typeof spec.title !== "string") continue;
      const ok = (Array.isArray(spec.tests) ? spec.tests : []).every((t) => PASSING.has(String(t.status)));
      const byTitle = out.get(f) ?? new Map<string, boolean>();
      byTitle.set(spec.title, (byTitle.get(spec.title) ?? true) && ok);
      out.set(f, byTitle);
    }
    for (const child of Array.isArray(suite.suites) ? suite.suites : []) walk(child, here);
  };
  for (const s of Array.isArray(report.suites) ? (report.suites as Suite[]) : []) walk(s, undefined);
  return out;
}

/** The compiler's output: the files with an error, from lines "<path>(line,col): error TS…". */
export function typeErrorFiles(text: string): Set<string> {
  const out = new Set<string>();
  for (const line of text.split("\n")) {
    const m = /^([^\s(][^(]*)\([0-9]+,[0-9]+\): error TS[0-9]+/.exec(line);
    if (m) out.add(m[1]!);
  }
  return out;
}

export interface MainRun {
  jobs: readonly { id: string; anchors: readonly string[] }[];
  testFiles: readonly string[];
  commit: string;
  test?: { passed: boolean; link: string; at: Date; unit?: Map<string, boolean>; browser?: Map<string, boolean>; browserTests?: Map<string, Map<string, boolean>> };
  typecheck?: { passed: boolean; link: string; at: Date; errors?: Set<string> };
  /** J-133: each test file's named criteria at the commit (src/planning/criteria.ts testCriteria). */
  criteria?: ReadonlyMap<string, readonly string[]>;
  /** J-134: each test file's named tests with the criteria they name. */
  tests?: ReadonlyMap<string, readonly { name: string; criteria: readonly string[] }[]>;
}

const under = (path: string, anchors: readonly string[]) => anchors.some((a) => (a.endsWith("/") ? path.startsWith(a) : path === a));

/** One integration and one type_check record for every test file of a known job, from one run on main. */
export function mainEvidence(o: MainRun): Evidence[] {
  const jobs = new Map(o.jobs.map((j) => [j.id, j.anchors]));
  const files = [...new Set(o.testFiles)].filter((f) => TEST_FILE.test(f) && jobs.has(TEST_PATH.exec(f)?.[1] ?? "")).sort();
  const out: Evidence[] = [];

  if (o.test) {
    const t = o.test;
    for (const f of files) {
      const report = f.endsWith(".spec.ts") ? t.browser : t.unit;
      const passed = t.passed || report?.get(f) === true;
      const named = o.criteria?.get(f);
      // J-134: each named test's own result: all passed when the check passed; else its own, or the file's.
      const own = t.browserTests?.get(f);
      const tests = o.tests?.get(f)?.filter((x) => x.criteria.length > 0)
        .map((x) => ({ name: x.name, criteria: [...x.criteria], passed: t.passed || (own?.get(x.name) ?? passed) }));
      out.push({ testNode: f, checkType: "integration", passed, runAt: t.at, commit: o.commit, runLink: t.link, ...(named ? { criteria: [...named] } : {}), ...(tests && tests.length > 0 ? { tests } : {}),
        summary: `test ${t.passed ? "passed" : passed ? "failed, but not this file" : "failed for this file"} on main at ${o.commit}` });
    }
  }

  if (o.typecheck) {
    const c = o.typecheck;
    const errors = c.errors;
    const sources = errors ? [...errors].filter((e) => !TEST_PATH.test(e)) : [];
    const uncovered = sources.some((s) => ![...jobs.values()].some((anchors) => under(s, anchors)));
    for (const f of files) {
      let passed = c.passed;
      if (!passed && errors !== undefined && !uncovered) {
        const anchors = jobs.get(TEST_PATH.exec(f)![1]!)!;
        passed = !errors.has(f) && !sources.some((s) => under(s, anchors));
      }
      out.push({ testNode: f, checkType: "type_check", passed, runAt: c.at, commit: o.commit, runLink: c.link,
        summary: `typecheck ${c.passed ? "passed" : passed ? "failed, but not for this file" : "failed for this file"} on main at ${o.commit}` });
    }
  }
  return out;
}
