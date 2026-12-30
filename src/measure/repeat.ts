// J-251 (ADR-0032, ADR-0041): runs the same tests again and again on the same code, to tell a test that fails at random from code that
// is wrong. It runs a product's code, so it holds no credential, and what it says is read as data (readRepeats). It calls no model.
// Tests: tests/J-251.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isTestPath } from "../build-job/job-patch.ts";

/** How often another job's test runs on main, and a job's own new tests on its code. */
export const MAIN_TIMES = 50, OWN_TIMES = 10;
/** A test, as a refused attempt's fact names it: a unit test only by its file. */
export interface TestName { file: string; title: string; project: string }
export interface Repeated extends TestName { passed: number; failed: number }
export const sameTest = (a: TestName, b: TestName) => a.file === b.file && a.title === b.title && a.project === b.project;

/** Playwright's JSON report of a repeated run, by test and browser project. A test that was cut off or skipped says nothing. */
export function browserRepeats(json: string): Repeated[] {
  const out: Repeated[] = [];
  type Suite = { title?: unknown; file?: unknown; specs?: any[]; suites?: Suite[] };
  const walk = (suite: Suite, titles: string[], file: string, top: boolean) => {
    const here = typeof suite.file === "string" ? suite.file : file;
    const named = top || typeof suite.title !== "string" || suite.title === "" ? titles : [...titles, suite.title];
    for (const spec of suite.specs ?? []) {
      const path = String(spec.file ?? here), at = { file: path.startsWith("tests/") ? path : `tests/${path}`, title: [...named, String(spec.title)].join(" › ") };
      for (const t of spec.tests ?? []) {
        const ended = t.results?.at(-1)?.status, one = { ...at, project: String(t.projectName ?? "") };
        if (t.status === "skipped" || ended === undefined || ended === "interrupted" || ended === "skipped") continue;
        let r = out.find((x) => sameTest(x, one));
        if (r === undefined) out.push(r = { ...one, passed: 0, failed: 0 });
        if (t.status === "expected") r.passed++; else r.failed++;
      }
    }
    for (const s of suite.suites ?? []) walk(s, named, here, false);
  };
  for (const s of (JSON.parse(json) as { suites?: Suite[] }).suites ?? []) walk(s, [], "", true);
  return out;
}

export type Run = (command: string[], o: { cwd: string; env: Record<string, string | undefined>; timeoutMs: number }) => number | null;
const spawned: Run = ([program, ...args], o) => spawnSync(program!, args, { cwd: o.cwd, env: o.env as NodeJS.ProcessEnv, timeout: o.timeoutMs, stdio: ["ignore", 2, 2] }).status;

/** Runs whole test files, or only the tests named, times over; what does not fit the time is left out. */
export function repeat(o: { dir: string; files: readonly string[]; only?: readonly TestName[]; times: number; timeoutMs: number; run?: Run; now?: () => number }): Repeated[] {
  const run = o.run ?? spawned, now = o.now ?? Date.now, until = now() + o.timeoutMs;
  // Nothing of the workflow reaches the product's code.
  const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(GITHUB_|ACTIONS_|AWS_|PATCH$|SUSPECTS$|NODE_TEST_CONTEXT$)/.test(k)));
  const out: Repeated[] = [], browser = o.files.filter((f) => f.endsWith(".spec.ts"));
  if (browser.length > 0) {
    const at = mkdtempSync(join(tmpdir(), "repeat-")), report = join(at, "report.json");
    const titles = [...new Set((o.only ?? []).filter((t) => browser.includes(t.file)).map((t) => t.title.split(" › ").at(-1)!.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&")))];
    try {
      run(["npx", "playwright", "test", ...browser, `--repeat-each=${o.times}`, "--reporter=json", `--global-timeout=${o.timeoutMs}`, "--trace=off", ...(titles.length === 0 ? [] : [`--grep=${titles.join("|")}`])],
        { cwd: o.dir, env: { ...clean, PLAYWRIGHT_JSON_OUTPUT_NAME: report }, timeoutMs: o.timeoutMs + 60_000 });
      out.push(...browserRepeats(readFileSync(report, "utf8")));
    } finally {
      rmSync(at, { recursive: true, force: true });
    }
  }
  for (const file of o.files.filter((f) => !f.endsWith(".spec.ts"))) {
    const r = { file, title: "", project: "", passed: 0, failed: 0 };
    for (let n = 0; n < o.times && now() < until; n++) if (run(["node", "--test", file], { cwd: o.dir, env: clean, timeoutMs: Math.max(1000, until - now()) }) === 0) r.passed++; else if (now() < until) r.failed++;
    out.push(r);
  }
  return o.only === undefined ? out : out.filter((r) => o.only!.some((t) => sameTest(t, r)));
}

const words = (v: unknown, max: number): v is string => typeof v === "string" && v.length <= max && !/[\u0000-\u001f\u007f]/.test(v);
/** Whether a test can be named to a job that runs it: its file is a job's test, and nothing else. */
export const isName = (v: any): v is TestName => typeof v === "object" && v !== null && isTestPath(v.file) && words(v.title, 2000) && words(v.project, 200);
export const encode = (v: unknown) => Buffer.from(JSON.stringify(v), "utf8").toString("base64");
function decoded(text: string): any[] {
  const v: unknown = JSON.parse(Buffer.from(text, "base64").toString("utf8"));
  if (!Array.isArray(v) || v.length > 1000) throw new Error("not a list of tests");
  return v;
}
export function readNames(text: string): TestName[] {
  const v = decoded(text);
  if (!v.every(isName)) throw new Error("not a list of tests");
  return v.map(({ file, title, project }) => ({ file, title, project }));
}
/** What the repeated runs said, from a job that ran a product's code; undefined when it says nothing that can be read. */
export function readRepeats(text: string | undefined): Repeated[] | undefined {
  try {
    const v = decoded(text ?? ""), count = (x: unknown) => Number.isSafeInteger(x) && (x as number) >= 0 && (x as number) <= 1000;
    return v.every((x) => isName(x) && count((x as Repeated).passed) && count((x as Repeated).failed)) ? v.map(({ file, title, project, passed, failed }) => ({ file, title, project, passed, failed })) : undefined;
  } catch { return undefined; }
}
