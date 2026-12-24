// J-123 (ADR-0040; kit SPEC E11): the planning agents (the product owner, proposing and revising, and the criteria
// reviewer) see the product's locked tests: an index pushed with their brief, one line per locked test file with the
// names of its tests, read by code; and retrieval, read_files, scoped by code to the product's tests/ and prd/. They
// answer with the answer tool, whose text is the JSON their instructions ask for, checked as before. Each read is kept.
import { plainPath } from "../build-job/job-patch.ts";
import { markOutsideContent } from "../untrusted/marked-data.ts";
import type { MeteredCall, ToolCall, ToolTurn } from "../run/run.ts";

/** At most this many turns; the last must answer. */
export const PLANNING_TURNS = 4;
/** At most this many characters returned by one read_files call. */
export const PLANNING_READ_CHARS = 60_000;
const TEST_FILE = /^tests\/(J-[0-9]{1,6})\/[A-Za-z0-9._\/-]+\.(test|spec)\.ts$/;

export const PLANNING_READ_TOOL = Object.freeze({
  name: "read_files",
  description: "Read files of the product repository's main, by path: its locked tests (tests/) and its PRDs (prd/).",
  strict: true,
  schema: {
    type: "object",
    properties: { paths: { type: "array", items: { type: "string" } } },
    required: ["paths"],
    additionalProperties: false,
  } as Record<string, unknown>,
});

export const ANSWER_TOOL = Object.freeze({
  name: "answer",
  description: "Give your final answer: the one JSON object your instructions ask for, as text.",
  strict: true,
  schema: {
    type: "object",
    properties: { text: { type: "string" } },
    required: ["text"],
    additionalProperties: false,
  } as Record<string, unknown>,
});

/** What a planning agent may see of the product's locked tests, and the reads it made. */
export interface PlanningContext {
  /** One line per locked test file (lockedTestIndex). */
  index: readonly string[];
  /** A file of the product's main, or undefined if it has none. Code checks the scope before calling it. */
  read(path: string): Promise<string | undefined>;
  /** Filled in by planningAsk: the paths read, and those refused, in order, once each. */
  reads: string[];
  refused: string[];
}

/** The rules every planning agent gets with the index, after its own instructions. */
export const PLANNING_RULES = [
  "The product's locked tests are listed in the index below: one line per test file, its job, and the names of its",
  "tests. They are locked: every criterion of every job must hold beside them, and no build may change them; only the",
  "owner can, in a pull request of tests alone. Read the ones that touch what you are deciding with read_files (paths",
  "under tests/ or prd/) before you answer, and give your answer with the answer tool, as the text of the one JSON",
  `object your instructions ask for. You have at most ${PLANNING_TURNS} turns; on the last you must answer.`,
].join("\n");

/** The names of the tests in a test file's source: the first argument of each test(...) or it(...) call, in order (J-149). */
export function testNames(source: string): string[] {
  const out: string[] = [];
  const re = /(?:^|[^.\w])(?:test|it)(?:\.only)?\(\s*(['"`])((?:\\.|(?!\1).)*)\1/gm;
  for (const m of source.matchAll(re)) out.push(m[2]!.replace(/\\(.)/g, "$1"));
  return out;
}

/** One index line per locked test file: its path, its job, and its tests' names; in path order. */
export function lockedTestIndex(files: readonly { path: string; content: string }[]): string[] {
  return files
    .filter((f) => TEST_FILE.test(f.path))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    .map((f) => {
      const names = testNames(f.content);
      return `${f.path} (job ${TEST_FILE.exec(f.path)![1]}): ${names.length > 0 ? names.join("; ") : "(no named tests)"}`;
    });
}

/** The index as a prompt block. */
export function indexBlock(p: PlanningContext): { label: string; content: string } {
  return { label: "the index of the product's locked tests", content: p.index.length > 0 ? p.index.join("\n") : "(none)" };
}

/**
 * The planning agent's conversation: each turn offers read_files and answer; the last forces answer. A read outside
 * tests/ and prd/ is refused, and the refusal shown. Returns the answer's text, for the agent's own checks, or ""
 * when none came, which those checks refuse. Errors from the call itself (a cap, a failed call) propagate.
 */
export async function planningAsk(o: { intentId: string; prompt: string; call: MeteredCall; planning: PlanningContext; marker: string }): Promise<string> {
  const turns: ToolTurn[] = [];
  for (let t = 0; t < PLANNING_TURNS; t++) {
    const last = t === PLANNING_TURNS - 1;
    const response = await o.call({ intentId: o.intentId, prompt: o.prompt, tools: [PLANNING_READ_TOOL, ANSWER_TOOL], choice: last ? ANSWER_TOOL.name : "any", turns: [...turns] });
    const calls = response.calls ?? [];
    const answer = calls.find((c) => c.name === ANSWER_TOOL.name);
    if (answer !== undefined) {
      const text = answer.input["text"];
      return typeof text === "string" ? text : "";
    }
    const results: ToolTurn["results"][number][] = [];
    for (const c of calls) results.push(c.name === PLANNING_READ_TOOL.name ? await answerRead(c, o.planning, o.marker) : { id: c.id, text: `There is no tool ${JSON.stringify(c.name)}.`, error: true });
    turns.push({ calls, results });
  }
  return "";
}

async function answerRead(c: ToolCall, p: PlanningContext, marker: string): Promise<{ id: string; text: string; error?: true }> {
  const paths = c.input["paths"];
  if (!Array.isArray(paths) || !paths.every((x) => typeof x === "string")) return { id: c.id, text: 'read_files takes {"paths": [<path>, ...]}', error: true };
  const parts: string[] = [];
  let chars = 0;
  let returned = 0;
  const refuse = (path: string, why: string) => { parts.push(`Not returned: ${JSON.stringify(path)}: ${why}.`); if (!p.refused.includes(path)) p.refused.push(path); };
  for (const path of paths as string[]) {
    if (!plainPath(path) || !(path.startsWith("tests/") || path.startsWith("prd/"))) { refuse(path, "outside tests/ and prd/"); continue; }
    const content = await p.read(path);
    if (content === undefined) { refuse(path, "not found"); continue; }
    if (returned > 0 && chars + content.length > PLANNING_READ_CHARS) { refuse(path, `over this turn's ${PLANNING_READ_CHARS} characters; read it in a later turn`); continue; }
    returned++;
    chars += content.length;
    parts.push(`From a file in the product repository (its path is the first line):\n${markOutsideContent(`${path}\n\n${content}`, marker)}`);
    if (!p.reads.includes(path)) p.reads.push(path);
  }
  return { id: c.id, text: parts.join("\n\n") || "No paths were given.", ...(returned === 0 ? { error: true as const } : {}) };
}

type Fetch = (url: string, init?: { headers?: Record<string, string> }) => Promise<Response>;

/**
 * The planning context for a product, from its main through GitHub's API with the job's read token: the tree is listed
 * once, each locked test file is read once for its tests' names, and read() serves tests/ and prd/ files (cached).
 */
export async function githubPlanningContext(fetch: Fetch, repository: string, token?: string): Promise<PlanningContext> {
  const headers = { "x-github-api-version": "2022-11-28", "user-agent": "factory-planning", ...(token ? { authorization: `Bearer ${token}` } : {}) };
  const tree = await fetch(`https://api.github.com/repos/${repository}/git/trees/HEAD?recursive=1`, { headers: { ...headers, accept: "application/vnd.github+json" } });
  if (!tree.ok) throw new Error(`GitHub refused listing ${repository}'s files (${tree.status})`);
  const listing = (await tree.json()) as { tree: { path: string; type: string }[]; truncated?: boolean };
  if (listing.truncated) throw new Error(`${repository} has too many files to list whole`);
  const cache = new Map<string, Promise<string | undefined>>();
  const read = (path: string) => {
    if (!cache.has(path)) {
      cache.set(path, (async () => {
        const res = await fetch(`https://api.github.com/repos/${repository}/contents/${path.split("/").map(encodeURIComponent).join("/")}`, { headers: { ...headers, accept: "application/vnd.github.raw+json" } });
        if (res.status === 404) return undefined;
        if (!res.ok) throw new Error(`GitHub refused reading ${repository}'s ${path} (${res.status})`);
        return res.text();
      })());
    }
    return cache.get(path)!;
  };
  const files: { path: string; content: string }[] = [];
  for (const e of listing.tree) {
    if (e.type !== "blob" || !TEST_FILE.test(e.path)) continue;
    const content = await read(e.path);
    if (content !== undefined) files.push({ path: e.path, content });
  }
  return { index: lockedTestIndex(files), read, reads: [], refused: [] };
}
