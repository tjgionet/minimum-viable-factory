// J-221: code that is written and never used. Pong's J-13 put what an obstacle hit does in a file that only its unit tests
// loaded: every check passed, and in the game the ball went straight through. A new source file that nothing but tests loads
// is given back to the agent. Tests: tests/J-221.

const SOURCE = /\.(ts|tsx|js|jsx|mjs)$/;
/** Where a mention loads nothing. */
const NOT_LOADED_BY = (path: string) => path.startsWith("tests/") || path.endsWith(".md");

/** Whether a text names a source file, as an import, a script's address or a command does. A comment line does not count. */
function names(text: string, path: string): boolean {
  const name = path.split("/").at(-1)!.replace(SOURCE, "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const mention = new RegExp(`[/'"\`]${name}(\\.(ts|tsx|js|jsx|mjs))?(?![\\w.-])`);
  return text.split("\n").some((line) => !/^\s*(\/\/|\/?\*)/.test(line) && mention.test(line));
}

/**
 * The new source files that no code of the product reaches, given its files before and the ones handed over. A product
 * whose files do not load each other yet is not judged, and neither is an index file, which is loaded by its folder's name.
 */
export function unusedFiles(before: { paths: readonly string[]; read: (path: string) => string | undefined }, files: readonly { path: string; content: string }[]): string[] {
  const given = new Map(files.map((f) => [f.path, f.content]));
  const old = before.paths.filter((p) => !NOT_LOADED_BY(p) && (SOURCE.test(p) || /\.(html|json)$/.test(p)) && !/(^|\/)package-lock\.json$/.test(p));
  const text = new Map(old.map((p) => [p, given.get(p) ?? before.read(p) ?? ""]));
  const sources = old.filter((p) => SOURCE.test(p));
  if (!sources.some((p) => sources.some((q) => q !== p && names(text.get(q)!, p)))) return [];
  let left = files.filter((f) => SOURCE.test(f.path) && !NOT_LOADED_BY(f.path) && !text.has(f.path) && !/(^|\/)index\.[a-z]+$/.test(f.path) && !f.path.endsWith(".d.ts"));
  for (let found = true; found;) {
    const used = left.filter((f) => [...text.values()].some((t) => names(t, f.path)));
    for (const f of used) text.set(f.path, f.content);
    left = left.filter((f) => !used.includes(f));
    found = used.length > 0;
  }
  return left.map((f) => f.path);
}

/** What the agent is told, and the refusal says. */
export const notUsed = (paths: readonly string[]): string =>
  `nothing but tests loads ${paths.join(", ")}, so the product does not do what ${paths.length === 1 ? "it says" : "they say"}. Use the new code where the product runs.`;
