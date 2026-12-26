// J-175 (ADR-0022): one command starts a new product repository with the files in product-template/.
//   infra/setup/product-repo.ts
//     startProduct({ root, url, owner, apply, git? }) -> { files, commit? }: the template as root's HEAD holds it, pushed
//       to url as the first commit on main. Refuses a repository that already has a branch or tag, and changes nothing
//       there. Without apply nothing is pushed. The commit carries owner's GitHub noreply address, never the address git
//       is set up with here: a product repository can be public.
//   npm run setup:product -- --repository <owner>/<name> [--apply]
// Each repository here is a folder; nothing reaches GitHub. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { startProduct } from "../../infra/setup/product-repo.ts";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const git = (...args: string[]) => {
  const r = spawnSync("git", args, { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
};
const emptyRepository = () => { const d = mkdtempSync(join(tmpdir(), "j175-")); git("init", "-q", "--bare", d); return d; };

test("an empty repository gets exactly the template's files, as one commit on main", () => {
  const url = emptyRepository();
  const { files } = startProduct({ root: ROOT, url, owner: "octocat", apply: true });
  assert.ok(files.includes(".github/workflows/ci.yml") && files.includes(".gitignore"));
  assert.equal(git("-C", url, "rev-parse", "main^{tree}"), git("-C", ROOT, "rev-parse", "HEAD:product-template"));
  assert.deepEqual(git("-C", url, "ls-tree", "-r", "--name-only", "main").split("\n").sort(), [...files].sort());
  assert.equal(git("-C", url, "rev-list", "--count", "--all"), "1");
  assert.equal(git("-C", url, "log", "-1", "--format=%an %ae %cn %ce", "main"),
    "octocat octocat@users.noreply.github.com octocat octocat@users.noreply.github.com");
});

test("without apply nothing is pushed", () => {
  const url = emptyRepository();
  const r = startProduct({ root: ROOT, url, owner: "octocat", apply: false });
  assert.ok(r.files.length > 0);
  assert.equal(r.commit, undefined);
  assert.equal(git("-C", url, "for-each-ref"), "");
});

test("a repository that already holds something is refused and left as it was", () => {
  const url = emptyRepository();
  startProduct({ root: ROOT, url, owner: "octocat", apply: true });
  const before = git("-C", url, "for-each-ref");
  for (const apply of [true, false]) assert.throws(() => startProduct({ root: ROOT, url, owner: "octocat", apply }), /not empty/);
  assert.equal(git("-C", url, "for-each-ref"), before);
});

test("a repository that cannot be read is an error, never taken for empty", () => {
  assert.throws(() => startProduct({ root: ROOT, url: join(tmpdir(), "j175-is-not-there"), owner: "octocat", apply: false }), /could not read/);
});
