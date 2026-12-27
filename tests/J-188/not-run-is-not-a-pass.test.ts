// J-188 (ADR-0032, kit V1): what did not run proves nothing. Found on 2026-12-26 by giving the gate a main whose checks
// were skipped: it recorded a pass for every job.
//   src/gate/job-evidence.ts  recordMain: a required check passes only when it concluded "success"; "skipped" and
//     "neutral" are recorded as failing. The test report is read when the check passed too:
//       - a browser test whose every run was skipped, or a .spec.ts file the report does not hold, did not pass;
//       - a unit file, whose skips the report cannot show, and any file when the report cannot be read, do not pass while
//         their text can skip a test (mayskip). A test skipped in one browser project and passing in another passed.
//     record (at a merge): a file that can skip a test is recorded as failing; main's own run then settles it.
//   src/gate/main-reports.ts  maySkip(text) -> whether a test file's text can skip a test: skip, fixme or todo, called
//     or given as an option.
// No network calls: GitHub is faked. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { jobEvidence } from "../../src/gate/job-evidence.ts";
import { maySkip } from "../../src/gate/main-reports.ts";
import { parseProductJobs, PRODUCT_CHECKS, productStore } from "../../src/build-job/product-jobs.ts";
import { provenJobIds } from "../../src/proof/proven.ts";
import { appOptions, BASE, github, GRAPH, PRD, PRD_PATH, PRODUCT, reader, T0, TEST_CHECK, TYPECHECK_CHECK } from "../J-106/records-fake.ts";

const JOBS = parseProductJobs(GRAPH, (p) => (p === PRD_PATH ? PRD : undefined));
const UNIT = "tests/J-1/scaffold.test.ts", SPEC = "tests/J-2/board.spec.ts";
const spec = (title: string, ...statuses: string[]) => ({ title, file: "J-2/board.spec.ts", tests: statuses.map((status) => ({ status })) });
const report = (...specs: object[]) => ({ "unit.txt": `pass ${UNIT}\n`, "playwright.json": JSON.stringify({ suites: [{ file: "J-2/board.spec.ts", specs }] }) });

/** Records one run on main, and returns what it recorded and which jobs are proven. */
async function main(o: { test?: string; typecheck?: string; unit?: string; spec?: string; report?: Record<string, string> } = {}) {
  const g = github({
    main: { "graph.md": GRAPH, [PRD_PATH]: PRD, [UNIT]: o.unit ?? "// J-1\n", [SPEC]: o.spec ?? 'test("one [J-2#1]", () => {});\ntest("two [J-2#2]", () => {});\n' },
    checks: { [BASE]: [TEST_CHECK({ conclusion: o.test ?? "success" }), TYPECHECK_CHECK({ conclusion: o.typecheck ?? "success" })] },
  });
  const r = await jobEvidence(appOptions(g)).recordMain({ repository: PRODUCT, readReports: async () => (o.report ? { ok: true, files: o.report } : { ok: false, detail: "expired" }) });
  assert.ok(r.ok, JSON.stringify(r));
  const store = await productStore(JOBS, reader(g.recordsFiles()));
  const of = (file: string, type = "integration") => r.recorded.find((e) => e.testNode === file && e.checkType === type)!;
  return { of, proven: await provenJobIds(store, PRODUCT_CHECKS, T0) };
}

test("a required check that was skipped or neutral on main is not a pass, and proves no job", async () => {
  assert.deepEqual((await main()).proven, ["J-1", "J-2"], "both ran and passed");
  for (const conclusion of ["skipped", "neutral"]) {
    const t = await main({ test: conclusion });
    assert.deepEqual([t.of(UNIT).passed, t.of(SPEC).passed, t.of(UNIT, "type_check").passed, t.proven], [false, false, true, []], `test ${conclusion}`);
    const k = await main({ typecheck: conclusion });
    assert.deepEqual([k.of(UNIT).passed, k.of(UNIT, "type_check").passed, k.proven], [true, false, []], `typecheck ${conclusion}`);
  }
});

test("a browser test the report shows as skipped does not pass, and the others in its file do", async () => {
  const one = await main({ report: report(spec("one [J-2#1]", "skipped", "skipped"), spec("two [J-2#2]", "expected", "expected")) });
  assert.deepEqual(one.of(SPEC).tests, [{ name: "one [J-2#1]", criteria: ["J-2#1"], passed: false }, { name: "two [J-2#2]", criteria: ["J-2#2"], passed: true }]);
  assert.equal(one.of(SPEC).passed, false);
  assert.deepEqual(one.proven, ["J-1"]);
  const project = await main({ report: report(spec("one [J-2#1]", "expected", "skipped"), spec("two [J-2#2]", "flaky")) });
  assert.deepEqual(project.proven, ["J-1", "J-2"], "it ran in one project");
  const literal = await main({ spec: 'test("one [J-2#1]", () => {});\ntest.skip("two [J-2#2]", () => {});\n', report: report(spec("one [J-2#1]", "expected"), spec("two [J-2#2]", "skipped")) });
  assert.deepEqual([literal.of(SPEC).tests, literal.of(SPEC).passed, literal.proven], [[{ name: "one [J-2#1]", criteria: ["J-2#1"], passed: true }], false, ["J-1"]]);
  const other = await main({ report: report(spec("a name the file's text does not show", "skipped")) });
  assert.ok(other.of(SPEC).tests!.every((t) => !t.passed), "a skipped test that cannot be placed fails its whole file");
});

test("a browser test file the report does not hold did not run", async () => {
  const m = await main({ report: { "unit.txt": `pass ${UNIT}\n`, "playwright.json": JSON.stringify({ suites: [] }) } });
  assert.deepEqual([m.of(SPEC).passed, m.proven], [false, ["J-1"]]);
});

test("where the report cannot tell, a file that can skip a test does not pass", async () => {
  const unit = await main({ unit: 'test("a", (t) => { t.skip(); });\n', report: report(spec("one [J-2#1]", "expected"), spec("two [J-2#2]", "expected")) });
  assert.deepEqual([unit.of(UNIT).passed, unit.proven], [false, ["J-2"]]);
  const unread = await main({ spec: 'test("one [J-2#1]", async () => { test.skip(true); });\n' });
  assert.deepEqual([unread.of(SPEC).passed, unread.proven], [false, ["J-1"]]);
  for (const t of ["it.skip('a', f)", "test.fixme('a', f)", "test('a', { skip: true }, f)", "t.skip()", "test.todo('a')", "describe.skip('a', f)"]) assert.equal(maySkip(t), true, t);
  for (const t of ["test('it does not skip a turn', f)", "const skipped = 1;", "// TODO later"]) assert.equal(maySkip(t), false, t);
});

test("at a merge, a job's test file that can skip a test is recorded as failing until main's own run settles it", async () => {
  const g = github();
  g.world.headFiles = { ...g.world.headFiles, [UNIT]: 'test("a [J-1#1]", (t) => { t.skip(); });\n' };
  const r = await jobEvidence(appOptions(g)).record({ repository: PRODUCT, pr: "6", job: "J-1" });
  assert.ok(r.ok, JSON.stringify(r));
  const e = r.recorded.find((x) => x.checkType === "integration")!;
  assert.deepEqual([e.passed, e.tests?.map((t) => t.passed)], [false, [false]]);
  assert.deepEqual(await provenJobIds(await productStore(JOBS, reader(g.recordsFiles())), PRODUCT_CHECKS, T0), []);
});
