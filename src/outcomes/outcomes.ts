// Outcomes are files the owner commits (PRD-001, J-101; ADR-0002). The factory reads outcomes only from outcomes/ on
// main, through git, never from the working copy, another branch, or anything a stranger can write such as an
// issue, comment, or pull request. An outcome is outcomes/<name>.md with a "# Title", a "Personas:" line, and a
// "## Done when" list. One that cannot be read stops the read, naming the file.
import { execFileSync } from "node:child_process";
import type { GraphStore } from "../store/graph-store.ts";
import { parseOutcome, type Outcome } from "./parse.ts";

export { parseOutcome, type Outcome };

/** The only ref outcomes are read from. */
export const OUTCOME_REF = "main";

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

/** Every outcome in outcomes/ at the tip of main, sorted by file name. */
export function readOutcomes(repo: string): Outcome[] {
  const commit = git(repo, "rev-parse", "--verify", `${OUTCOME_REF}^{commit}`).trim();
  const entries = git(repo, "ls-tree", "-z", commit, "--", "outcomes/").split("\0").filter((e) => e !== "");
  const files = entries
    .map((e) => /^\d+ (\w+) [0-9a-f]+\t(.*)$/s.exec(e))
    .filter((m): m is RegExpExecArray => m !== null && m[1] === "blob" && /^outcomes\/[^/]+\.md$/.test(m[2]!))
    .map((m) => m[2]!)
    .sort();
  return files.map((file) => parseOutcome(file, commit, git(repo, "show", `${commit}:${file}`)));
}

/** Adds an outcome node for each outcome on main not already in the store. Returns the ids added. */
export async function ingestOutcomes(store: GraphStore, repo: string): Promise<string[]> {
  const added: string[] = [];
  for (const o of readOutcomes(repo)) {
    if (await store.getNode(o.id)) continue;
    await store.addNode({
      id: o.id,
      graph: "prd",
      kind: "outcome",
      title: o.title,
      payload: { file: o.file, commit: o.commit, personas: o.personas, doneWhen: o.doneWhen },
    });
    added.push(o.id);
  }
  return added;
}
