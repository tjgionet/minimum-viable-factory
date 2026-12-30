// J-261 (ADR-0046): a module that nothing the factory runs loads is code that looks like a control and is none. From each
// command in a workflow or an npm script, and each file infra bundles into a function, the modules it loads are followed. Pure:
// the caller reads the files. Tests: tests/J-261.
import { posix } from "node:path";

/** Modules nothing live loads that are kept, each with why. The owner decides which go: their tests are locked (ADR-0005). */
export const KEPT: Readonly<Record<string, string>> = {
  "src/deps/npm-registry.ts": "part of the dependency request, below",
  "src/deps/verify.ts": "the dependency request of ADR-0009 (J-305): no agent can make one yet, so an agent cannot add a package, and a person does",
  "src/gate/enforce.ts": "part of the dependency request, above",
  "src/gate/patch.ts": "the first gate's path lock (J-203); src/build-job/job-patch.ts took its place, and its locked tests still hold it",
  "src/gate/run.ts": "the first gate (J-202); src/gate/job-writer.ts took its place, and its locked tests still hold it",
  "src/gate/validate.ts": "the first gate's checks (J-202); a product's own CI took their place, and their locked tests still hold them",
  "src/outcomes/outcomes.ts": "reads outcomes from git (J-101); the workflows check main out themselves, and its locked tests still hold it",
  "src/run/claim.ts": "claims and split requests (J-105); one workflow run for a job took their place, and their locked tests still hold them",
  "src/store/file.ts": "the graph kept in a folder (J-401); the records branch took its place, and the tests of other jobs still use it",
  "src/tools/allowlist.ts": "the first tool lists (J-302); src/run/role-tools.ts took their place, and their locked tests still hold them",
};

/** The commands that only check the factory: these npm scripts, and these workflows. What only they load does nothing for a product. */
const CHECK_SCRIPT = /^(?:test|typecheck|canary|check:.*)$/, CHECK_WORKFLOWS = ["ci.yml", "canary.yml"];
/** Where the checks themselves are. */
const CHECKS = /^src\/(?:canary|consistency)\//;

const COMMAND = /\bnode\s+(?:--[\w-]+(?:=\S+)?\s+)*((?:src|infra)\/[\w/.-]+\.ts)\b/g;
const commands = (text: string): string[] => text.split("\n").filter((l) => !/^\s*#/.test(l)).flatMap((l) => [...l.matchAll(COMMAND)].map((m) => m[1]!));

/** The modules a file loads when it runs, by path, and those it takes only types from. */
export function loads(path: string, text: string): { runs: string[]; types: string[] } {
  const runs: string[] = [], types: string[] = [];
  const add = (to: string[], from: string) => { if (from.startsWith(".") && from.endsWith(".ts")) to.push(posix.join(posix.dirname(path), from)); };
  const code = text.replace(/^\s*\/\/.*$/gm, "");
  for (const m of code.matchAll(/^(?:import|export)\s+(type\s+)?([\w*{][^;"']*?)\s*from\s*["']([^"']+)["']/gm)) {
    const names = /^\{([^}]*)\}$/.exec(m[2]!)?.[1]?.split(",").map((n) => n.trim()).filter((n) => n !== "");
    add(m[1] !== undefined || (names !== undefined && names.every((n) => n.startsWith("type "))) ? types : runs, m[3]!);
  }
  for (const m of code.matchAll(/(?:^import\s*|\bimport\(\s*|\bnew URL\(\s*)["']([^"']+)["']/gm)) add(runs, m[1]!);
  return { runs, types };
}
/** Whether a file has only types: a module that takes them loads nothing. */
const onlyTypes = (text: string) => !/^(?:export\s+)?(?:default|async|function|const|let|var|class|enum)\b|^export\s*(?:\{|\*)/m.test(text);

/**
 * J-262: the tests a PRD of promises names, as [test: path "name"], that are not there, or that exercise a module nothing the
 * factory runs loads: such a test passes, and says nothing of what the factory does.
 */
export function promiseFindings(prd: { file: string; text: string }, read: (path: string) => string | undefined, kept: Readonly<Record<string, string>> = KEPT): string[] {
  return [...prd.text.matchAll(/\[test: (\S+) "([^"]*)"\]/g)].flatMap(([, path, name]) => {
    const text = read(path!);
    if (text === undefined || !text.includes(name!)) return [`${prd.file} names a test that is not there: ${path} "${name}"`];
    return loads(path!, text).runs.filter((p) => Object.hasOwn(kept, p)).map((p) => `${prd.file} counts ${path} as proof, and it tests ${p}, which nothing the factory runs loads`);
  });
}

/** Each file given is by its path from the repository's root: src/ and infra/ whole, the workflows, and package.json's scripts. */
export function connectedFindings(o: { files: ReadonlyMap<string, string>; workflows: readonly { file: string; text: string }[]; scripts: Readonly<Record<string, string>>; kept?: Readonly<Record<string, string>> }): string[] {
  const kept = o.kept ?? KEPT, live = new Set<string>(), checks = new Set<string>();
  const follow = (seen: Set<string>, path: string): void => {
    const text = o.files.get(path);
    if (text === undefined || seen.has(path)) return;
    seen.add(path);
    const { runs, types } = loads(path, text);
    for (const p of runs) follow(seen, p);
    for (const p of types) if (onlyTypes(o.files.get(p) ?? "")) follow(seen, p);
  };
  for (const w of o.workflows) for (const p of commands(w.text)) follow(CHECK_WORKFLOWS.includes(w.file.split("/").at(-1)!) ? checks : live, p);
  for (const [name, command] of Object.entries(o.scripts)) for (const p of commands(command)) follow(CHECK_SCRIPT.test(name) ? checks : live, p);
  const out: string[] = [];
  for (const path of [...o.files.keys()].filter((p) => p.startsWith("src/")).sort()) {
    const used = live.has(path) || (checks.has(path) && CHECKS.test(path));
    if (!used && !Object.hasOwn(kept, path)) out.push(`${path} is loaded by ${checks.has(path) ? "the factory's own checks only" : "nothing the factory runs"}: connect it, remove it, or say why it is kept (src/consistency/connected.ts)`);
    if (used && Object.hasOwn(kept, path)) out.push(`${path} is listed as kept though unused, and the factory runs it: take it off the list`);
  }
  for (const [path, why] of Object.entries(kept)) {
    if (!o.files.has(path)) out.push(`${path} is listed as kept though unused, and is not there: take it off the list`);
    if (why.trim() === "") out.push(`${path} is listed as kept though unused, with no reason`);
  }
  return out;
}
