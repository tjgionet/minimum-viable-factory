// J-225 (ADR-0052 point 2): what a fault looks like in the project it was seen in, from a checkout of it: the story of the job
// it is about, the test that failed or was wrong, and the change that showed it. A test's name alone says nothing of what
// went wrong. What cannot be read is said, never left out in silence. Tests: tests/J-225.
import { execFile } from "node:child_process";
import type { Fault } from "./fault.ts";

const TIMEOUT_MS = 60_000;
/** The most characters of one item, so that a large change does not crowd out the rest. */
export const SEEN_CHARS = 12_000;
const cut = (s: string) => (s.length <= SEEN_CHARS ? s : `${s.slice(0, SEEN_CHARS)}\n… cut here: ${s.length - SEEN_CHARS} more characters`);

/** The fault with what the checkout shows of it put after its own words and before its raw records. */
export async function seenIn(fault: Fault, dir: string): Promise<Fault> {
  if (fault.look === undefined) return fault;
  const git = (...args: string[]) => new Promise<string | undefined>((done) => {
    execFile("git", ["-C", dir, ...args], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, timeout: TIMEOUT_MS }, (e, out) => done(e === null ? out : undefined));
  });
  const more: Fault["about"] = [];
  const add = (label: string, content: string | undefined) => { more.push({ label, content: content === undefined ? "It could not be read." : cut(content.trim()) }); };
  for (const job of fault.look.jobs) {
    let story: string | undefined;
    for (const path of (await git("ls-files", "--", "prd/*.md"))?.split("\n").filter((p) => p !== "") ?? []) {
      const text = await git("show", `HEAD:${path}`) ?? "";
      const m = new RegExp(`^(#{1,6}) ${job}\\b.*$`, "m").exec(text);
      if (m === null) continue;
      const rest = text.slice(m.index + m[0].length), end = rest.search(new RegExp(`^#{1,${m[1]!.length}} `, "m"));
      story = `${m[0]}${end < 0 ? rest : rest.slice(0, end)}`;
      break;
    }
    add(`the job ${job}, as the project planned it`, story);
  }
  for (const { commit, paths } of fault.look.at) {
    // The parents come too, to tell what the commit changed.
    if (await git("cat-file", "-e", `${commit}^{commit}`) === undefined || await git("rev-parse", "--is-shallow-repository") !== "false\n") await git("fetch", "--quiet", "--no-tags", "--depth", "2", "origin", commit);
    for (const path of paths) add(`the test file ${path} at ${commit.slice(0, 7)}`, await git("show", `${commit}:${path}`));
    add(`what ${commit.slice(0, 7)} changed`, await git("show", "-m", "--first-parent", "--no-color", "--no-ext-diff", "--no-textconv", "--format=%s", commit, "--", ".", ":!*package-lock.json"));
  }
  return { ...fault, about: [...fault.about.slice(0, 1), ...more, ...fault.about.slice(1)] };
}
