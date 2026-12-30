// J-249 (ADR-0058 point 4): shows that each promise's test fails on a copy of the product that breaks the promise. The product
// names the copies, in tests/<job>/broken-copies.json. It runs the product's code and calls no model. Tests: tests/J-249.
import { cpSync, existsSync, globSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { testCriteria } from "../planning/criteria.ts";
import { passes } from "./mutation.ts";

export interface BrokenCopy { criterion: string; path: string; from: string; to: string }
export const RESULTS = ["caught", "missed", "invalid"] as const;
export interface CopiesReport { commit: string; copies: { criterion: string; path: string; result: (typeof RESULTS)[number] }[] }

export const RULE = /^(?:J-[0-9]{1,6}#[0-9]{1,3}|PRD-[0-9]{3,6}-C[0-9]{1,3})$/;
export const sourcePath = (p: unknown): p is string => typeof p === "string" && /^src\/[\w./-]{1,300}$/.test(p) && !p.split("/").some((x) => x === "" || x === "." || x === "..");

export function readCopies(text: string): BrokenCopy[] {
  const v: unknown = JSON.parse(text);
  if (!Array.isArray(v) || v.length === 0) throw new Error("the broken copies are not a list of at least one");
  for (const [i, c] of v.entries()) {
    const no = (why: string): never => { throw new Error(`broken copy ${i + 1} ${why}`); };
    if (typeof c !== "object" || c === null || Object.keys(c).sort().join() !== "criterion,from,path,to") no("does not hold criterion, path, from and to, and nothing else");
    if (typeof c.criterion !== "string" || !RULE.test(c.criterion)) no("names no rule");
    if (!sourcePath(c.path)) no("is not of a file under src/");
    if (typeof c.from !== "string" || c.from === "" || typeof c.to !== "string" || c.from === c.to) no("changes nothing");
  }
  return v as BrokenCopy[];
}

/** Runs only this rule's test in this file. */
export function testCommand(file: string, criterion: string): string[] {
  const named = `(?<![A-Za-z0-9])${criterion}(?![0-9])`;
  return file.endsWith(".spec.ts") ? ["npx", "playwright", "test", file, "--reporter=line", `--grep=${named}`] : ["node", "--test", `--test-name-pattern=${named}`, file];
}

export async function runCopies(o: { dir: string; commit: string; copies: readonly BrokenCopy[]; typecheck?: readonly string[]; timeoutMs: number }): Promise<CopiesReport> {
  const dir = mkdtempSync(join(tmpdir(), "broken-"));
  try {
    cpSync(o.dir, dir, { recursive: true, filter: (p) => p === o.dir || !["node_modules", ".git"].includes(basename(p)) });
    if (existsSync(join(o.dir, "node_modules"))) symlinkSync(join(o.dir, "node_modules"), join(dir, "node_modules"));
    const tests = globSync("tests/**/*.{test,spec}.ts", { cwd: dir }).sort().map((file) => ({ file, rules: new Set(testCriteria(readFileSync(join(dir, file), "utf8")).flatMap((t) => t.criteria)) }));
    const holds = async (criterion: string) => {
      for (const t of tests) if (t.rules.has(criterion) && !(await passes(testCommand(t.file, criterion), dir, o.timeoutMs))) return false;
      return true;
    };
    for (const c of new Set(o.copies.map((x) => x.criterion))) {
      if (!tests.some((t) => t.rules.has(c))) throw new Error(`no test names ${c}`);
      if (!(await holds(c))) throw new Error(`the test of ${c} does not pass on the product as it is`);
    }
    const report: CopiesReport = { commit: o.commit, copies: [] };
    for (const c of o.copies) {
      const path = join(dir, c.path), whole = existsSync(path) ? readFileSync(path, "utf8") : "", parts = whole.split(c.from);
      if (parts.length !== 2) throw new Error(`${c.path} holds the text that ${c.criterion}'s copy replaces ${parts.length - 1} times, not once`);
      writeFileSync(path, parts.join(c.to));
      const result = o.typecheck && !(await passes(o.typecheck, dir, o.timeoutMs)) ? "invalid" : (await holds(c.criterion)) ? "missed" : "caught";
      report.copies.push({ criterion: c.criterion, path: c.path, result });
      writeFileSync(path, whole);
    }
    return report;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
