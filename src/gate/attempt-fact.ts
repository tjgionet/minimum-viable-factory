// J-117 (ADR-0035 point 1; kit SPEC section 5, facts; E9's sign of a gap): what a refused implementation attempt
// learned, computed by code from the patch and the product's own CI reports, never by a model. The gate records it
// with the refused attempt (src/gate/attempt-records.ts), and the job's next implementer brief shows the latest one
// (src/build-job/build-job.ts). Tests: tests/J-117/attempt-fact.test.ts, tests/J-118.
import { createHash } from "node:crypto";

export const FACT_CAPS = Object.freeze({ diffChars: 8000, tests: 10, messageChars: 600, typecheckChars: 2000 });
/** The most characters of an attempt's stated approach (ADR-0050). */
const STRATEGY_CHARS = 300;

export interface FailingTest { file: string; title: string; project: string; message: string }
export interface AttemptFact {
  /** The product's main commit the attempt was built on. */
  base: string;
  changed: string[];
  diff: string;
  tests: FailingTest[];
  unitFiles: string[];
  typecheck?: string;
  unreadable?: string[];
  /** testsHash of the job's own tests at base (ADR-0036): a fact whose tests changed since is not shown. */
  testsSha256?: string;
  /** The approach the attempt said it took (ADR-0050 point 2). */
  strategy?: string;
}

/** An approach as it is kept: one line within its cap; undefined when nothing is left. */
export function oneLineStrategy(text: string): string | undefined {
  const line = text.replace(/[\u0000-\u0020\u007f\s]+/g, " ").trim().slice(0, STRATEGY_CHARS).trim();
  return line === "" ? undefined : line;
}
export const isStrategy = (v: unknown): v is string => typeof v === "string" && oneLineStrategy(v) === v;
/** Whether two approaches are the same words, whatever their case, spacing and punctuation. */
export const sameStrategy = (a: string, b: string): boolean => {
  const words = (s: string) => s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w !== "").join(" ");
  return words(a) === words(b);
};

/** The SHA-256, in hex, of JSON.stringify of the files' [path, content] pairs in path order (ADR-0036). */
export function testsHash(files: readonly { path: string; content: string }[]): string {
  const pairs = [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)).map((f) => [f.path, f.content]);
  return createHash("sha256").update(JSON.stringify(pairs)).digest("hex");
}
/** What reading a check's report artifact gave (src/gate/job-evidence.ts ReadReports). */
export type ReportRead = { ok: true; files: Record<string, string> } | { ok: false; detail: string };

const ANSI = /\u001b\[[0-9;]*[A-Za-z]/g;
const CUT = "… (cut)";
const lines = (text: string) => {
  const out = text.split("\n");
  if (out.at(-1) === "") out.pop();
  return out;
};

/** The most line pairs compared to find what changed; a larger change is shown as one run. */
const MAX_PAIRS = 9_000_000;

/** Runs of changed lines, in order: from line `at` of a (from 0), `removed` lines of a gave way to `added`. */
function changedRuns(a: readonly string[], b: readonly string[]): { at: number; removed: string[]; added: string[] }[] {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  const x = a.slice(start, a.length - end);
  const y = b.slice(start, b.length - end);
  if (x.length === 0 && y.length === 0) return [];
  if (x.length * y.length > MAX_PAIRS) return [{ at: start, removed: x, added: y }];
  // common[i * w + j]: the most lines x from i and y from j have in common, in order.
  const w = y.length + 1;
  const common = new Uint32Array((x.length + 1) * w);
  for (let i = x.length - 1; i >= 0; i--) {
    for (let j = y.length - 1; j >= 0; j--) {
      common[i * w + j] = x[i] === y[j] ? common[(i + 1) * w + j + 1]! + 1 : Math.max(common[(i + 1) * w + j]!, common[i * w + j + 1]!);
    }
  }
  const runs: { at: number; removed: string[]; added: string[] }[] = [];
  let i = 0;
  let j = 0;
  while (i < x.length || j < y.length) {
    if (i < x.length && j < y.length && x[i] === y[j]) { i++; j++; continue; }
    const run = { at: start + i, removed: [] as string[], added: [] as string[] };
    while ((i < x.length || j < y.length) && !(i < x.length && j < y.length && x[i] === y[j])) {
      if (j >= y.length || (i < x.length && common[(i + 1) * w + j]! >= common[i * w + j + 1]!)) run.removed.push(x[i++]!);
      else run.added.push(y[j++]!);
    }
    runs.push(run);
  }
  return runs;
}

/** A file's changed lines (J-210): each run's removed ones, then its added ones; a run after the first says where it starts. */
function fileDiff(path: string, before: string | undefined, after: string): string[] {
  return [
    `--- ${path}${before === undefined ? " (new)" : ""}`,
    ...changedRuns(before === undefined ? [] : lines(before), lines(after)).flatMap((r, n) => [
      ...(n > 0 ? [`@@ line ${r.at + 1}`] : []), ...r.removed.map((l) => `-${l}`), ...r.added.map((l) => `+${l}`),
    ]),
  ];
}

export function failingTests(json: string): FailingTest[] | undefined {
  let report: any;
  try {
    report = JSON.parse(json);
  } catch {
    return undefined;
  }
  const out: FailingTest[] = [];
  const path = (file: string) => (file.startsWith("tests/") ? file : `tests/${file}`);
  const walk = (suite: any, titles: string[], file: string | undefined, top: boolean) => {
    const here = typeof suite?.file === "string" ? path(suite.file) : file;
    // The file's own suite is not a describe: its title is the file's name.
    const named = top || typeof suite?.title !== "string" || suite.title === "" ? titles : [...titles, suite.title];
    for (const spec of Array.isArray(suite?.specs) ? suite.specs : []) {
      const f = typeof spec?.file === "string" ? path(spec.file) : here;
      for (const t of Array.isArray(spec?.tests) ? spec.tests : []) {
        if (t?.status !== "unexpected") continue;
        const results = Array.isArray(t.results) ? t.results : [];
        const last = results.at(-1);
        const raw = typeof last?.error?.message === "string" ? last.error.message
          : typeof last?.errors?.[0]?.message === "string" ? last.errors[0].message : "";
        out.push({
          file: f ?? "", title: [...named, String(spec?.title ?? "")].join(" › "), project: String(t.projectName ?? ""),
          message: raw.replace(ANSI, "").slice(0, FACT_CAPS.messageChars),
        });
      }
    }
    for (const child of Array.isArray(suite?.suites) ? suite.suites : []) walk(child, named, here, false);
  };
  for (const s of Array.isArray(report?.suites) ? report.suites : []) walk(s, [], undefined, true);
  return out;
}

export function attemptFact(o: {
  base: string; files: readonly { path: string; before?: string; after: string }[]; test?: ReportRead; typecheck?: ReportRead;
  /** The job's own test files at base (ADR-0036). */
  tests?: readonly { path: string; content: string }[];
  strategy?: string;
}): AttemptFact {
  const files = [...o.files].sort((x, y) => (x.path < y.path ? -1 : x.path > y.path ? 1 : 0));
  let diff = files.flatMap((f) => fileDiff(f.path, f.before, f.after)).join("\n");
  if (diff.length > FACT_CAPS.diffChars) diff = diff.slice(0, FACT_CAPS.diffChars - CUT.length - 1) + "\n" + CUT;

  const unreadable: string[] = [];
  let tests: FailingTest[] = [];
  let unitFiles: string[] = [];
  if (o.test !== undefined) {
    if (!o.test.ok) unreadable.push(`test report: ${o.test.detail}`);
    else {
      const pw = o.test.files["playwright.json"];
      if (pw !== undefined) {
        const found = failingTests(pw);
        if (found === undefined) unreadable.push("test report: playwright.json is not JSON");
        else tests = found.slice(0, FACT_CAPS.tests);
      }
      const unit = o.test.files["unit.txt"];
      if (unit !== undefined) unitFiles = unit.split("\n").map((l) => /^fail (\S+)$/.exec(l.trim())?.[1]).filter((p): p is string => p !== undefined);
    }
  }
  let typecheck: string | undefined;
  if (o.typecheck !== undefined) {
    if (!o.typecheck.ok) unreadable.push(`typecheck report: ${o.typecheck.detail}`);
    else if (o.typecheck.files["typecheck.txt"] !== undefined) typecheck = o.typecheck.files["typecheck.txt"].slice(0, FACT_CAPS.typecheckChars);
  }
  return {
    base: o.base, changed: files.map((f) => f.path), diff, tests, unitFiles,
    ...(typecheck !== undefined ? { typecheck } : {}), ...(unreadable.length > 0 ? { unreadable } : {}),
    ...(o.tests !== undefined ? { testsSha256: testsHash(o.tests) } : {}),
    ...(o.strategy !== undefined ? { strategy: o.strategy } : {}),
  };
}

/** Throws unless v is a fact within the caps: the records hold nothing else under `fact`. */
export function checkFact(v: unknown): AttemptFact {
  const str = (x: unknown, max = 100_000): x is string => typeof x === "string" && x.length <= max;
  const list = (x: unknown, each: (y: unknown) => boolean, max: number) => Array.isArray(x) && x.length <= max && x.every(each);
  const f = v as AttemptFact;
  const ok = typeof v === "object" && v !== null && !Array.isArray(v)
    && str(f.base) && f.base !== ""
    && list(f.changed, (p) => str(p, 500), 200)
    && str(f.diff, FACT_CAPS.diffChars)
    && list(f.tests, (t: any) => typeof t === "object" && t !== null && str(t.file, 500) && str(t.title, 2000) && str(t.project, 200) && str(t.message, FACT_CAPS.messageChars), FACT_CAPS.tests)
    && list(f.unitFiles, (p) => str(p, 500), 200)
    && (f.typecheck === undefined || str(f.typecheck, FACT_CAPS.typecheckChars))
    && (f.unreadable === undefined || list(f.unreadable, (u) => str(u, 1200), 2))
    && (f.testsSha256 === undefined || (typeof f.testsSha256 === "string" && /^[0-9a-f]{64}$/.test(f.testsSha256)))
    && (f.strategy === undefined || isStrategy(f.strategy));
  if (!ok) throw new Error("a refused attempt's fact is not a fact within its caps (ADR-0035)");
  return f;
}

/** At most this many earlier attempts' failures are listed beside the latest (ADR-0037). */
export const EARLIER_ATTEMPTS = 4;

/** The fact as the implementer's brief shows it, with the failures of earlier attempts that still apply (ADR-0037). */
export function factText(f: AttemptFact, earlier: readonly AttemptFact[] = []): string {
  const approaches = [...earlier, f].flatMap((x) => x.strategy ?? []);
  const out: string[] = approaches.length === 0 ? [] : ["Approaches already tried, oldest first. None worked: choose a different one.", ...approaches.map((s) => `- ${s}`), ""];
  out.push(`It was built on ${f.base} and changed: ${f.changed.join(", ") || "(nothing)"}.`);
  if (f.tests.length > 0) {
    out.push("", "Failing tests:");
    for (const t of f.tests) out.push(`- ${t.file} [${t.project}] ${t.title}`, ...t.message.split("\n").map((l) => `    ${l}`));
  }
  if (f.unitFiles.length > 0) out.push("", "Failing unit test files:", ...f.unitFiles.map((p) => `- ${p}`));
  if (f.typecheck !== undefined) out.push("", "The type check's output:", f.typecheck);
  if (f.unreadable !== undefined) out.push("", "Reports that could not be read:", ...f.unreadable.map((u) => `- ${u}`));
  out.push("", "The change it made:", f.diff || "(none)");
  // Each earlier failing test once, newest message first, and none the latest attempt already lists.
  const key = (t: FailingTest) => `${t.file}\u0000${t.project}\u0000${t.title}`;
  const seen = new Set(f.tests.map(key));
  const tests: FailingTest[] = [];
  const units: string[] = [];
  for (const e of [...earlier].reverse()) {
    for (const t of e.tests) if (!seen.has(key(t))) { seen.add(key(t)); tests.push(t); }
    for (const u of e.unitFiles) if (!f.unitFiles.includes(u) && !units.includes(u)) units.push(u);
  }
  if (tests.length > 0 || units.length > 0) {
    out.push("", "Tests that failed in earlier attempts too: fix them together with the ones above.");
    for (const t of tests) out.push(`- ${t.file} [${t.project}] ${t.title}`, ...t.message.split("\n").map((l) => `    ${l}`));
    for (const u of units) out.push(`- unit test file ${u}`);
  }
  return out.join("\n");
}
