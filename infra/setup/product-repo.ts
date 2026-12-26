// J-175 (ADR-0022): starts a new product repository with the files in product-template/. Tests: tests/J-175.
import { spawnSync } from "node:child_process";

/**
 * Pushes the template, as root's HEAD holds it, to an empty repository as the first commit on its main. git holds the
 * folder as a tree already, so nothing is copied and no uncommitted or untracked file can go along. The push is not
 * forced: a main that appears meanwhile refuses it.
 */
export function startProduct(o: { root: string; url: string; owner: string; apply: boolean; git?: readonly string[] }): { files: string[]; commit?: string } {
  const identity = `${o.owner}@users.noreply.github.com`;
  const env = {
    ...process.env, GIT_TERMINAL_PROMPT: "0",
    GIT_AUTHOR_NAME: o.owner, GIT_AUTHOR_EMAIL: identity, GIT_COMMITTER_NAME: o.owner, GIT_COMMITTER_EMAIL: identity,
  };
  const git = (what: string, ...args: string[]) => {
    const r = spawnSync("git", ["-C", o.root, ...(o.git ?? []), ...args], { encoding: "utf8", env });
    if (r.status !== 0) throw new Error(`${what}: ${(r.stderr || r.error?.message || "git failed").trim()}`);
    return r.stdout.trim();
  };
  if (git(`could not read ${o.url}`, "ls-remote", o.url) !== "") {
    throw new Error(`${o.url} is not empty: the template only starts a new repository, so nothing was pushed`);
  }
  const tree = git("could not read product-template", "rev-parse", "HEAD:product-template");
  const files = git("could not list product-template", "ls-tree", "-r", "--name-only", "--full-tree", tree).split("\n");
  if (!o.apply) return { files };
  const commit = git("could not make the commit", "commit-tree", tree, "-m", "Start from the factory's product template");
  git(`could not push to ${o.url}`, "push", "--quiet", o.url, `${commit}:refs/heads/main`);
  return { files, commit };
}
