// J-212 (ADR-0052 point 2): what a search covers, as checkouts on disk, and how code searches them. git's own regular
// expressions do the matching, with a time limit, so a pattern an agent wrote runs as data. Tests: tests/J-212.
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Match, Place } from "./variant-search.ts";

export interface Checkout { repository: string; dir: string }
const TIMEOUT_MS = 20_000, AROUND = 4;
/** Documents and lock files say what code does or uses; they are not where a fault runs. */
const NOT_CODE = [":!*.md", ":!*package-lock.json"];

const git = (dir: string, args: string[]) => new Promise<{ code: number; out: string }>((done) => {
  execFile("git", ["-C", dir, ...args], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, timeout: TIMEOUT_MS }, (e, out) =>
    done({ code: e === null ? 0 : typeof e.code === "number" ? e.code : -1, out }));
});

export function searchPlaces(checkouts: readonly Checkout[]) {
  return {
    async places(): Promise<Place[]> {
      return Promise.all(checkouts.map(async (c) => {
        const [head, files] = await Promise.all([git(c.dir, ["rev-parse", "HEAD"]), git(c.dir, ["ls-files", "--", ".", ...NOT_CODE])]);
        if (head.code !== 0 || files.code !== 0) throw new Error(`${c.repository} could not be read`);
        return { repository: c.repository, commit: head.out.trim(), files: files.out.split("\n").filter((f) => f !== "").length };
      }));
    },
    async grep(pattern: string): Promise<Match[] | undefined> {
      const out: Match[] = [];
      for (const c of checkouts) {
        // 1 is no match; anything else is a bad pattern, or no answer in time.
        const r = await git(c.dir, ["grep", "-nIEz", "--no-color", "-e", pattern, "--", ".", ...NOT_CODE]);
        if (r.code === 1) continue;
        if (r.code !== 0) return undefined;
        for (const m of r.out.matchAll(/([^\0\n]+)\0([0-9]+)\0([^\n]*)/g)) out.push({ repository: c.repository, path: m[1]!, line: Number(m[2]), text: m[3]! });
      }
      return out;
    },
    async around(m: Match): Promise<string> {
      const dir = checkouts.find((c) => c.repository === m.repository)!.dir;
      const lines = readFileSync(join(dir, m.path), "utf8").split("\n");
      return lines.slice(Math.max(0, m.line - 1 - AROUND), m.line + AROUND).map((l) => l.slice(0, 300)).join("\n");
    },
  };
}
