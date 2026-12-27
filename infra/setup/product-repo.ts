// J-175 (ADR-0022): starts a new product repository with the files in product-template/. Tests: tests/J-175.
import { spawnSync } from "node:child_process";

interface Options { root: string; url: string; owner: string; apply: boolean; git?: readonly string[] }

/** git in root, its commits carrying the owner's GitHub noreply address, and the template as root's HEAD holds it. */
function templateGit(o: Options) {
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
  const refs = git(`could not read ${o.url}`, "ls-remote", o.url);
  const tree = git("could not read product-template", "rev-parse", "HEAD:product-template");
  const files = git("could not list product-template", "ls-tree", "-r", "--name-only", "--full-tree", tree).split("\n");
  return { git, refs, tree, files };
}

/**
 * Pushes the template, as root's HEAD holds it, to an empty repository as the first commit on its main. git holds the
 * folder as a tree already, so nothing is copied and no uncommitted or untracked file can go along. The push is not
 * forced: a main that appears meanwhile refuses it.
 */
export function startProduct(o: Options): { files: string[]; commit?: string } {
  const { git, refs, tree, files } = templateGit(o);
  if (refs !== "") throw new Error(`${o.url} is not empty: the template only starts a new repository, so nothing was pushed`);
  if (!o.apply) return { files };
  const commit = git("could not make the commit", "commit-tree", tree, "-m", "Start from the factory's product template");
  git(`could not push to ${o.url}`, "push", "--quiet", o.url, `${commit}:refs/heads/main`);
  return { files, commit };
}

/**
 * J-183: makes the template repository's main hold the template as root's HEAD holds it, as one commit on top of what
 * is there. The push is not forced, so no history is replaced. Tests: tests/J-183.
 */
export function publishTemplate(o: Options): { files: string[]; current: boolean; commit?: string } {
  const { git, refs, tree, files } = templateGit(o);
  const main = refs.split("\n").find((l) => l.endsWith("\trefs/heads/main"))?.split("\t")[0];
  if (main !== undefined) {
    git(`could not fetch ${o.url}`, "fetch", "--quiet", "--no-tags", "--no-write-fetch-head", o.url, "refs/heads/main");
    if (git("could not read the template repository", "rev-parse", `${main}^{tree}`) === tree) return { files, current: true };
  }
  if (!o.apply) return { files, current: false };
  const commit = git("could not make the commit", "commit-tree", tree, ...(main === undefined ? [] : ["-p", main]), "-m", "The factory's product template");
  git(`could not push to ${o.url}`, "push", "--quiet", o.url, `${commit}:refs/heads/main`);
  return { files, current: false, commit };
}
