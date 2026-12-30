// J-106 slice: a patch for one job of a product, as data, and the path rules the gate holds it to (AGENTS.md "What
// you may change", ADR-0004, ADR-0005, ADR-0022). Two stages, each its own pull request in the product repository:
//   tests:           files only under tests/<job>/.
//   implementation:  files only under the job's anchors, and never tests/, .github/ or any .git* path, graph.md,
//                    prd/, package.json, lockfiles, .npmrc or node_modules/: those judge the work or pull code in.
// The gate reads the anchors itself, from the product's graph.md at the commit the patch was built on; it never takes
// them from the patch. A patch is whole files: it adds or replaces, never deletes or renames.
// Tests: tests/J-106/job-patch.test.ts.
import { secretProblem } from "../enterprise/secrets.ts";
import { isStrategy } from "../gate/attempt-fact.ts";
import { plainPath } from "./paths.ts";
import { isLearned, isReliedOn, type Learned } from "./learned.ts";
import { testCriteria } from "../planning/criteria.ts";

export type Stage = "tests" | "implementation";

export interface JobPatch {
  repository: string;
  job: string;
  stage: Stage;
  /** The product's main commit the patch was built on. The gate refuses it if main has moved. */
  baseSha: string;
  title: string;
  files: { path: string; content: string }[];
  /** The implementer's approach (J-184), recorded with what a refused attempt learned. */
  strategy?: string;
  /** What the implementer says a later job needs, and the facts of earlier jobs it relied on (J-257). */
  learned?: Learned[];
  reliedOn?: string[];
}

/** The reason codes (ADR-0015). */
export const JOB_PATCH_REFUSALS = {
  factoryRepository: "factory_repository",
  notGranted: "repository_not_granted",
  badPatch: "bad_patch",
  pathNotAllowed: "path_not_allowed",
  doesNotParse: "does_not_parse",
  noTestFile: "no_test_file",
  criteriaTags: "criteria_tags",
  addsSecret: "adds_secret",
} as const;
export type JobPatchRefusal = (typeof JOB_PATCH_REFUSALS)[keyof typeof JOB_PATCH_REFUSALS];
type Refused = { ok: false; reason: JobPatchRefusal; detail: string };

export const MAX_FILES = 40;
export const MAX_FILE_BYTES = 128 * 1024;
export const MAX_PATCH_BYTES = 384 * 1024;
const JOB_ID = /^J-[0-9]{1,6}$/;
const SHA = /^[0-9a-f]{40}$/;
/** Test files the product's `npm test` runs. */
/** A job's test file: a unit test (*.test.ts) or a Playwright browser test (*.spec.ts, ADR-0024). */
export const TEST_FILE = /[^/]\.(test|spec)\.ts$/;
/** Paths an implementation never changes, whatever its anchors say. */
const NEVER_IMPLEMENTATION = [
  (p: string) => p === "tests" || p.startsWith("tests/"),
  // plainPath already refuses every hidden segment; this names the rule for .github/ and .git* on its own.
  (p: string) => p.split("/").some((s) => s.toLowerCase().startsWith(".git")),
  (p: string) => p === "graph.md" || p === "prd" || p.startsWith("prd/"),
  (p: string) => /(^|\/)(package\.json|package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|\.npmrc)$/.test(p),
  (p: string) => p.split("/").includes("node_modules"),
];

/** J-218: the test file with nothing in it, if there is one. It passes every check and proves nothing. */
export const blankTest = (files: readonly { path: string; content: string }[]): string | undefined => files.find((f) => TEST_FILE.test(f.path) && f.content.trim() === "")?.path;

const refuse = (reason: JobPatchRefusal, detail: string): Refused => ({ ok: false, reason, detail });
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** The path of a job's test file, and nothing that a path could be besides. */
export const isTestPath = (path: unknown): path is string => typeof path === "string" && plainPath(path) && /^tests\/J-[0-9]{1,6}\//.test(path) && TEST_FILE.test(path);

/** Whether a path is inside an anchor: the anchored file itself, or under an anchored directory ("src/"). */
function inAnchor(path: string, anchor: string): boolean {
  if (anchor.endsWith("/")) return path.startsWith(anchor);
  return path === anchor;
}

/** Whether the stage may write this path for this job. Anchors come from the product's graph.md, read by the caller. */
export function allowedPath(path: string, stage: Stage, job: string, anchors: readonly string[]): boolean {
  if (!plainPath(path) || !JOB_ID.test(job)) return false;
  if (stage === "tests") return path.startsWith(`tests/${job}/`);
  if (NEVER_IMPLEMENTATION.some((never) => never(path))) return false;
  return anchors.some((a) => inAnchor(path, a));
}

/** The pull request's branch: the job, the stage, and the patch's content, so one patch is one branch. */
export function jobBranch(patch: JobPatch, digest: (s: string) => string): string {
  const content = digest(JSON.stringify([patch.baseSha, patch.files]));
  return `factory/${patch.job.toLowerCase()}/${patch.stage === "tests" ? "tests" : "code"}-${content.slice(0, 12)}`;
}

/** The checks on the patch alone (the gate adds the anchors and the repository's state). */
export function checkJobPatch(patch: JobPatch, ctx: { factoryRepository: string; granted: readonly string[]; anchors: readonly string[]; criteria?: readonly string[]; productCriteria?: readonly string[] }):
  { ok: true } | Refused {
  if (same(patch.repository, ctx.factoryRepository)) {
    return refuse(JOB_PATCH_REFUSALS.factoryRepository, "a job patch never changes this factory repository (ADR-0022)");
  }
  if (!ctx.granted.some((g) => same(g, patch.repository))) {
    return refuse(JOB_PATCH_REFUSALS.notGranted, `the gate GitHub App is not installed on ${patch.repository}`);
  }
  if (!JOB_ID.test(patch.job)) return refuse(JOB_PATCH_REFUSALS.badPatch, `${JSON.stringify(patch.job)} is not a job ID`);
  if (patch.stage !== "tests" && patch.stage !== "implementation") return refuse(JOB_PATCH_REFUSALS.badPatch, "the stage is neither tests nor implementation");
  if (!SHA.test(patch.baseSha)) return refuse(JOB_PATCH_REFUSALS.badPatch, "the base is not a commit SHA");
  if (patch.files.length === 0 || patch.files.length > MAX_FILES) return refuse(JOB_PATCH_REFUSALS.badPatch, `a patch has 1 to ${MAX_FILES} files`);
  const seen = new Set<string>();
  let total = 0;
  for (const f of patch.files) {
    if (seen.has(f.path)) return refuse(JOB_PATCH_REFUSALS.badPatch, `${f.path} is in the patch twice`);
    seen.add(f.path);
    const size = Buffer.byteLength(f.content, "utf8");
    total += size;
    if (size > MAX_FILE_BYTES) return refuse(JOB_PATCH_REFUSALS.badPatch, `${f.path} is over ${MAX_FILE_BYTES} bytes`);
    if (!allowedPath(f.path, patch.stage, patch.job, ctx.anchors)) {
      const may = patch.stage === "tests" ? `tests/${patch.job}/` : `the job's anchors (${ctx.anchors.join(", ") || "none"}), outside tests/, .github/, graph.md, prd/ and package files`;
      return refuse(JOB_PATCH_REFUSALS.pathNotAllowed, `the ${patch.stage} stage of ${patch.job} may change only ${may}, not ${JSON.stringify(f.path)}`);
    }
  }
  if (total > MAX_PATCH_BYTES) return refuse(JOB_PATCH_REFUSALS.badPatch, `the patch is over ${MAX_PATCH_BYTES} bytes`);
  const secret = secretProblem([...patch.files, ...(patch.learned ?? []).map((f) => ({ path: "what it learned", content: f.statement }))]); // J-255
  if (secret !== undefined) return refuse(JOB_PATCH_REFUSALS.addsSecret, secret);
  if (patch.stage === "tests" && !patch.files.some((f) => TEST_FILE.test(f.path))) {
    return refuse(JOB_PATCH_REFUSALS.noTestFile, `a tests patch has at least one tests/${patch.job}/*.test.ts or *.spec.ts file`);
  }
  const blank = patch.stage === "tests" ? blankTest(patch.files) : undefined;
  if (blank !== undefined) return refuse(JOB_PATCH_REFUSALS.noTestFile, `${blank} is empty`);
  // J-197: tests merge while the product's checks are red, and are then locked, so a syntax error is refused here.
  // The parser is taken when it is needed: the console carries this file, and may not load a system module.
  for (const f of patch.files) {
    if (!f.path.endsWith(".ts")) continue;
    try { process.getBuiltinModule("node:module").stripTypeScriptTypes(f.content); } catch (e) {
      return refuse(JOB_PATCH_REFUSALS.doesNotParse, `${f.path} is not valid TypeScript: ${String((e as Error).message).split("\n")[0]!.slice(0, 200)}`);
    }
  }
  // J-133 (ADR-0042 point 1): each test names the job's criteria it proves, and every criterion is named.
  if (patch.stage === "tests" && ctx.criteria !== undefined) {
    // J-135 (ADR-0045 point 2): with the product's criteria by source, a test may name any of them.
    const own = new Set(ctx.productCriteria ?? ctx.criteria);
    const tests = patch.files.filter((f) => TEST_FILE.test(f.path)).flatMap((f) => testCriteria(f.content).map((t) => ({ ...t, path: f.path })));
    if (tests.length > 0) {
      const named = new Set<string>();
      for (const t of tests) {
        if (t.criteria.length === 0) return refuse(JOB_PATCH_REFUSALS.criteriaTags, `${t.path}: the test "${t.name.slice(0, 120)}" names no criterion; end its name with [${patch.job}#n]`);
        const other = t.criteria.find((c) => !own.has(c));
        if (other !== undefined) return refuse(JOB_PATCH_REFUSALS.criteriaTags, `${t.path}: the test "${t.name.slice(0, 120)}" names ${other}, which is not ${ctx.productCriteria ? "a criterion of the product" : `one of ${patch.job}'s criteria (${ctx.criteria.join(", ")})`}`);
        for (const c of t.criteria) named.add(c);
      }
      const missed = ctx.criteria.filter((c) => !named.has(c));
      if (missed.length > 0) return refuse(JOB_PATCH_REFUSALS.criteriaTags, `no test names ${missed.join(", ")}; every criterion of ${patch.job} is named by a test`);
      // J-155 (kit 0.19.0): one test per criterion; a criterion's cases are a table inside its one test.
      const seen = new Set<string>();
      for (const t of tests) {
        if (t.criteria.length > 1) return refuse(JOB_PATCH_REFUSALS.criteriaTags, `${t.path}: the test "${t.name.slice(0, 120)}" names ${t.criteria.length} criteria; one test per criterion, so split it`);
        const c = t.criteria[0]!;
        if (seen.has(c)) return refuse(JOB_PATCH_REFUSALS.criteriaTags, `${t.path}: the test "${t.name.slice(0, 120)}" names ${c}, which another test of this patch names; one test per criterion, its cases as a table inside it`);
        seen.add(c);
      }
    }
  }
  return { ok: true };
}

/** The most paths one stage's reads may list (src/store/agent-work.ts MAX_READS). */
const MAX_READ_PATHS = 200;

/** The paths a builder read, handed from the agent job to the gate as one base64 line (J-113, ADR-0031 point 7). */
export function encodeReads(paths: readonly string[]): string {
  return Buffer.from(JSON.stringify(paths), "utf8").toString("base64");
}

/** Reads the paths a builder read; "" is none. Anything but distinct plain paths, at most 200 of them, is refused. */
export function decodeReads(text: string): string[] {
  if (text === "") return [];
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(text)) throw new Error("the reads are not one base64 line");
  let v: unknown;
  try {
    v = JSON.parse(Buffer.from(text, "base64").toString("utf8"));
  } catch {
    throw new Error("the reads are not JSON");
  }
  if (!Array.isArray(v) || !v.every((p) => typeof p === "string" && plainPath(p))) throw new Error("the reads are not a list of plain paths");
  if (new Set(v).size !== v.length) throw new Error("a path is in the reads twice");
  if (v.length > MAX_READ_PATHS) throw new Error(`the reads list more than ${MAX_READ_PATHS} paths`);
  return v as string[];
}

/** J-223: Linux starts no program with a longer variable, and the gate's job gets the patch as one. */
export const MAX_HANDED_OVER = 120_000;
/** What a packed patch begins with in base64; a JSON object never does. */
const PACKED = "H4sI";
// Taken when it is needed, like the parser above.
const zlib = () => process.getBuiltinModule("node:zlib");

/** One base64 line, packed if it would be too long to hand over. */
export function encodeJobPatch(patch: JobPatch): string {
  const json = Buffer.from(JSON.stringify(patch), "utf8"), plain = json.toString("base64");
  if (plain.length <= MAX_HANDED_OVER) return plain;
  const packed = zlib().gzipSync(json).toString("base64");
  if (packed.length > MAX_HANDED_OVER) throw new Error(`the patch is ${json.length} bytes, too long to hand over to the gate`);
  return packed;
}

/** Reads a patch handed over by an agent job. Anything not exactly a JobPatch is refused. */
export function decodeJobPatch(text: string): JobPatch {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(text)) throw new Error("the patch is not one base64 line");
  let v: any;
  try {
    const bytes = Buffer.from(text, "base64");
    v = JSON.parse((text.startsWith(PACKED) ? zlib().gunzipSync(bytes, { maxOutputLength: 4 * MAX_PATCH_BYTES }) : bytes).toString("utf8"));
  } catch {
    throw new Error("the patch is not JSON");
  }
  const exactKeys = (o: unknown, keys: string[]) =>
    typeof o === "object" && o !== null && !Array.isArray(o) && JSON.stringify(Object.keys(o).sort()) === JSON.stringify([...keys].sort());
  const str = (x: unknown) => typeof x === "string" && x !== "";
  const fields = ["repository", "job", "stage", "baseSha", "title", "files"];
  const may: Record<string, (x: unknown) => boolean> = { strategy: isStrategy, learned: isLearned, reliedOn: isReliedOn };
  if (!exactKeys(v, [...fields, ...Object.keys(may).filter((k) => typeof v === "object" && v !== null && k in v)]) || !Object.entries(may).every(([k, ok]) => !(k in v) || ok(v[k]))) throw new Error("the patch does not have exactly a job patch's fields");
  if (!str(v.repository) || !str(v.job) || !str(v.title) || !str(v.baseSha)) throw new Error("the patch's repository, job, base or title is missing");
  if (v.stage !== "tests" && v.stage !== "implementation") throw new Error("the patch's stage is neither tests nor implementation");
  if (!Array.isArray(v.files) || v.files.length === 0) throw new Error("the patch has no files");
  for (const f of v.files) {
    if (!exactKeys(f, ["path", "content"]) || !str(f.path) || typeof f.content !== "string") throw new Error("a file in the patch is malformed");
  }
  return v as JobPatch;
}
