// J-172 (ADR-0033 point 3; kit V4): a mutation run over a product: one small wrong change to its code at a time, and
// whether its own tests notice. A missed change may also be one that alters nothing a person could see: a person judges.
// It calls no model. Tests: tests/J-172/mutation-run.test.ts.
import { spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import type { ProductFile } from "../enterprise/mandates.ts";

export interface Mutant { path: string; line: number; before: string; after: string; text: string }
export type Missed = Omit<Mutant, "text">;
export interface MutationReport { commit: string; total: number; tried: number; noticed: number; invalid: number; missed: Missed[] }

export const MAX_LINE = 200;
const SWAP: Readonly<Record<string, string>> = {
  "===": "!==", "!==": "===", "<=": "<", ">=": ">", "<": "<=", ">": ">=", "&&": "||", "||": "&&", true: "false", false: "true",
};
/** What is skipped whole, then what can change. A bare < or > counts only between spaces, so a type's do not. */
const TOKEN = new RegExp([
  /\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\[\s\S]|[^`\\])*`/,
  /(?<=(?:^|[(,=:[!&|?{};\n]|\breturn)[ \t]*)\/(?![/*])(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\\n[])+\/[a-z]*/,
  /[A-Za-z_$][\w$]*/, /===|!==|<=|>=|&&|\|\||=>|(?<=\s)[<>](?=\s)/, /(?:\d[\d_]*\.\d*|\.\d+)(?:e[+-]?\d+)?|\d[\w]*/,
].map((r) => r.source).join("|"), "g");

export function mutants(files: readonly ProductFile[]): Mutant[] {
  const out: Mutant[] = [];
  for (const f of files.filter((x) => /^src\/.+\.ts$/.test(x.path)).sort((a, b) => (a.path < b.path ? -1 : 1))) {
    for (const m of f.text.matchAll(TOKEN)) {
      const to = Object.hasOwn(SWAP, m[0]) ? SWAP[m[0]] : /^\d+$/.test(m[0]) ? String(Number(m[0]) + 1) : undefined;
      if (to === undefined) continue;
      const text = f.text.slice(0, m.index) + to + f.text.slice(m.index + m[0].length);
      const line = f.text.slice(0, m.index).split("\n").length;
      const at = (s: string) => s.split("\n")[line - 1]!.trim().slice(0, MAX_LINE);
      out.push({ path: f.path, line, before: at(f.text), after: at(text), text });
    }
  }
  return out;
}

export function sample<T>(list: readonly T[], limit: number): T[] {
  if (list.length <= limit) return [...list];
  return Array.from({ length: limit }, (_, i) => list[Math.floor((i * list.length) / limit)]!);
}

/** A process and all it started, in process groups of their own too, as Playwright's server is. */
function family(root: number): number[] {
  const rows = spawnSync("ps", ["-eo", "pid=,ppid="], { encoding: "utf8" }).stdout.trim().split("\n").map((l) => l.trim().split(/\s+/).map(Number));
  const out = [root];
  for (const pid of out) out.push(...rows.filter(([, parent]) => parent === pid).map(([child]) => child!));
  return out;
}

/** Whether the command passes: exit 0 within the time. When the time is up, all it started ends with it. */
export function passes([program, ...args]: readonly string[], cwd: string, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve, reject) => {
    // Inside a test run, node skips the tests of a run started with this set, and they would count as passing.
    const { NODE_TEST_CONTEXT: _, ...env } = process.env;
    const p = spawn(program!, args, { cwd, env, stdio: "ignore", detached: true });
    const kill = (pid: number) => { try { process.kill(pid, "SIGKILL"); } catch { /* already gone */ } };
    const timer = setTimeout(() => family(p.pid!).forEach(kill), timeoutMs);
    p.on("error", (e) => { clearTimeout(timer); reject(e); });
    p.on("exit", (code) => { clearTimeout(timer); kill(-p.pid!); resolve(code === 0); });
  });
}

function sources(dir: string, at = "src"): ProductFile[] {
  if (!existsSync(join(dir, at))) return [];
  return readdirSync(join(dir, at), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? sources(dir, `${at}/${e.name}`) : e.isFile() ? [{ path: `${at}/${e.name}`, text: readFileSync(join(dir, at, e.name), "utf8") }] : []);
}

export async function runMutation(o: {
  dir: string; commit: string; typecheck?: readonly string[]; tests: readonly (readonly string[])[]; limit: number;
  budgetMs: number; timeoutMs: number; shard?: { index: number; of: number };
}): Promise<MutationReport> {
  const started = Date.now();
  const copy = mkdtempSync(join(tmpdir(), "mutation-"));
  try {
    cpSync(o.dir, copy, { recursive: true, filter: (p) => p === o.dir || !["node_modules", ".git"].includes(basename(p)) });
    if (existsSync(join(o.dir, "node_modules"))) symlinkSync(join(o.dir, "node_modules"), join(copy, "node_modules"));
    const noticed = async () => {
      for (const t of o.tests) if (!(await passes(t, copy, o.timeoutMs))) return true;
      return false;
    };
    if ((o.typecheck && !(await passes(o.typecheck, copy, o.timeoutMs))) || (await noticed())) throw new Error("the product's checks do not pass on its unchanged code");
    const files = sources(o.dir);
    const all = mutants(files);
    const report: MutationReport = { commit: o.commit, total: all.length, tried: 0, noticed: 0, invalid: 0, missed: [] };
    const shard = o.shard ?? { index: 0, of: 1 };
    for (const m of sample(all, o.limit).filter((_, i) => i % shard.of === shard.index)) {
      if (Date.now() - started >= o.budgetMs) break;
      writeFileSync(join(copy, m.path), m.text);
      report.tried++;
      if (o.typecheck && !(await passes(o.typecheck, copy, o.timeoutMs))) report.invalid++;
      else if (await noticed()) report.noticed++;
      else report.missed.push({ path: m.path, line: m.line, before: m.before, after: m.after });
      writeFileSync(join(copy, m.path), files.find((f) => f.path === m.path)!.text);
    }
    return report;
  } finally {
    rmSync(copy, { recursive: true, force: true });
  }
}

export function mergeReports(reports: readonly MutationReport[]): MutationReport {
  const [first] = reports;
  if (!first) throw new Error("no report to merge");
  if (reports.some((r) => r.commit !== first.commit)) throw new Error("the reports are not of one commit");
  if (reports.some((r) => r.total !== first.total)) throw new Error("the reports do not have one total");
  const sum = (k: "tried" | "noticed" | "invalid") => reports.reduce((n, r) => n + r[k], 0);
  const missed = reports.flatMap((r) => r.missed).sort((a, b) => (a.path === b.path ? a.line - b.line : a.path < b.path ? -1 : 1));
  return { commit: first.commit, total: first.total, tried: sum("tried"), noticed: sum("noticed"), invalid: sum("invalid"), missed };
}
