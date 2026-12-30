// J-106 slice: the agent job reads a product repository's main as a shallow git clone, with no credential (the
// product repository is public, and an agent job holds no write access anyway). Files are read from git's objects at
// the cloned commit, never from the working tree, so what the model sees is exactly that commit.
// Nothing goes through a shell. Tests: tests/J-106/build-job.test.ts.
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ProductSnapshot } from "./build-job.ts";

const REPOSITORY = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}$/;

function git(cwd: string, args: string[]): string {
  const r = spawnSync("git", args, {
    cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_CONFIG_NOSYSTEM: "1" },
  });
  if (r.status !== 0) throw new Error(`git ${args[0]} failed: ${(r.stderr || "").trim().split("\n")[0]}`);
  return r.stdout;
}

/**
 * Clones the repository's main into a new private folder and reads it. `url` is for tests; by default it is the
 * repository on github.com. The folder is removed by dispose().
 */
export function gitSnapshot(repository: string, o: { url?: string; /** J-219: accepted tests that are not on main yet, by job; read at their commit. */ held?: readonly { job: string; commit: string }[] } = {}): ProductSnapshot & { dispose(): void } {
  if (!REPOSITORY.test(repository)) throw new Error(`${JSON.stringify(repository)} is not owner/name`);
  const dir = mkdtempSync(join(tmpdir(), "product-"));
  try {
    const url = o.url ?? `https://github.com/${repository}.git`;
    git(dir, ["-c", "credential.helper=", "clone", "--quiet", "--depth", "1", "--no-tags", "--branch", "main", "--", url, "repo"]);
    const repo = join(dir, "repo");
    const sha = git(repo, ["rev-parse", "HEAD"]).trim();
    const paths = git(repo, ["ls-tree", "-r", "--name-only", "-z", sha]).split("\0").filter((p) => p !== "");
    const blobs = new Map<string, string>();
    for (const line of git(repo, ["ls-tree", "-r", "-z", sha]).split("\0")) {
      const m = /^100[0-9]{3} blob ([0-9a-f]{40})\t(.+)$/s.exec(line);
      if (m) blobs.set(m[2]!, m[1]!);
    }
    const waiting: string[] = [];
    for (const h of o.held ?? []) {
      if (!/^[0-9a-f]{40}$/.test(h.commit) || !/^J-[0-9]{1,6}$/.test(h.job)) throw new Error("held tests are not a job and a commit");
      if (paths.some((p) => p.startsWith(`tests/${h.job}/`))) continue; // tests on main come before them
      git(repo, ["-c", "credential.helper=", "fetch", "--quiet", "--depth", "1", "--no-tags", "origin", h.commit]);
      for (const line of git(repo, ["ls-tree", "-r", "-z", h.commit, "--", `tests/${h.job}/`]).split("\0")) {
        const m = /^100[0-9]{3} blob ([0-9a-f]{40})\t(.+)$/s.exec(line);
        if (m) { blobs.set(m[2]!, m[1]!); paths.push(m[2]!); waiting.push(m[2]!); }
      }
    }
    return {
      sha,
      paths,
      waiting,
      read: (path) => {
        const blob = blobs.get(path);
        return blob === undefined ? undefined : git(repo, ["cat-file", "blob", blob]);
      },
      dispose: () => rmSync(dir, { recursive: true, force: true }),
    };
  } catch (e) {
    rmSync(dir, { recursive: true, force: true });
    throw e;
  }
}
