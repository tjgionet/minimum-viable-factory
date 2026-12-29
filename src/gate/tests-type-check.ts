// J-240 (ADR-0027, ADR-0005): what is wrong with a job's tests themselves, from the product's type check. The job's code may not
// change them, so an error of their own would let no code pass. Before that code exists, a test that loads it cannot pass
// either, so only a file that loads nothing of the product can be told to be at fault. Tests: tests/J-240.
import { posix } from "node:path";

const IMPORT = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)["'](\.{1,2}\/[^"']+)["']/g;

/** The type check's errors in these files that no code could mend. */
export function ownErrors(typecheckText: string, files: readonly { path: string; content: string }[]): string[] {
  const byPath = new Map(files.map((f) => [f.path, f.content]));
  const loadsCode = (path: string, seen = new Set<string>()): boolean => {
    if (seen.has(path)) return false;
    seen.add(path);
    return [...byPath.get(path)!.matchAll(IMPORT)].some((m) => {
      const to = posix.join(posix.dirname(path), m[1]!);
      // A file that is not one of these is the product's, or an earlier job's, which may load the product.
      const own = [to, `${to}.ts`, to.replace(/\.js$/, ".ts")].find((p) => byPath.has(p));
      return own === undefined || loadsCode(own, seen);
    });
  };
  return typecheckText.split("\n").map((l) => l.trim()).filter((l) => {
    const m = /^(tests\/[^(\s]+)\([0-9]+,[0-9]+\): error TS([0-9]+)/.exec(l);
    return m !== null && m[2] !== "2307" && byPath.has(m[1]!) && !loadsCode(m[1]!);
  });
}
