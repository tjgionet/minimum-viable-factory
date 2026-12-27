// J-183 (ADR-0022 point 5, ADR-0049 point 6): a new project's repository starts with the factory's files. The owner,
// 2026-12-26: "Can you have the starter files be automatically added from the factory itself during new repo provisioning?"
// GitHub's own page makes the repository from a template repository, so no credential of the factory's creates one.
//
//   src/config.ts                 TEMPLATE_REPOSITORY, the public template repository
//   infra/setup/product-repo.ts   publishTemplate({ root, url, owner, apply, git? }) -> { files, current, commit? }: makes
//     url's main hold product-template/ as root's HEAD holds it, as a commit on top of what is there. current: it did already.
//   src/consistency/template.ts   templateProblem({ fetch, repository, tree }) -> undefined, or why the template repository is
//     not product-template/ (whose git tree is `tree`)
//   npm run setup:template [-- --apply]; npm run check:template, which CI runs on main
// Each repository here is a folder; nothing reaches GitHub. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { publishTemplate } from "../../infra/setup/product-repo.ts";
import { REPOSITORY, TEMPLATE_REPOSITORY } from "../../src/config.ts";
import { templateProblem } from "../../src/consistency/template.ts";
import { renderSetup } from "../../src/console/views.ts";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const git = (...args: string[]) => {
  const r = spawnSync("git", args, { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
};
const folder = () => mkdtempSync(join(tmpdir(), "j183-"));
const emptyRepository = () => { const d = folder(); git("init", "-q", "--bare", d); return d; };
const commitAll = (root: string) => { git("-C", root, "add", "-A"); git("-C", root, "-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "-m", "x"); };
/** A small factory of its own, so that publishing writes nothing into this repository. */
const factory = () => {
  const root = folder();
  git("init", "-q", root);
  cpSync(join(ROOT, "product-template"), join(root, "product-template"), { recursive: true, filter: (p) => !p.includes("node_modules") });
  commitAll(root);
  return root;
};
const template = (root: string) => git("-C", root, "rev-parse", "HEAD:product-template");

test("the template repository holds exactly product-template, and a later change goes on top of it", () => {
  const root = factory(), url = emptyRepository();
  const publish = (apply = true) => publishTemplate({ root, url, owner: "octocat", apply });
  const dry = publish(false);
  assert.ok(dry.files.includes(".github/workflows/ci.yml"));
  assert.deepEqual([dry.current, dry.commit, git("-C", url, "for-each-ref")], [false, undefined, ""], "without apply nothing is pushed");

  const first = publish().commit;
  assert.equal(git("-C", url, "rev-parse", "main^{tree}"), template(root));
  assert.equal(git("-C", url, "log", "-1", "--format=%ae %ce", "main"), "octocat@users.noreply.github.com octocat@users.noreply.github.com");
  const again = publish();
  assert.deepEqual([again.current, again.commit, git("-C", url, "rev-parse", "main")], [true, undefined, first], "nothing to change, nothing pushed");

  writeFileSync(join(root, "product-template/.gitignore"), "node_modules/\nnew/\n");
  commitAll(root);
  assert.equal(publish(false).current, false);
  publish();
  assert.equal(git("-C", url, "rev-parse", "main^{tree}"), template(root));
  assert.equal(git("-C", url, "rev-parse", "main~1"), first, "no history is replaced");
});

test("a template repository that differs, is missing or cannot be read is a problem, never taken for current", async () => {
  const asked: string[] = [];
  const problem = (status: number, body: unknown = {}) => templateProblem({
    repository: "acme/template", tree: "a".repeat(40),
    fetch: async (url: string) => { asked.push(url); return { ok: status === 200, status, json: async () => body }; },
  });
  const holding = (sha: string) => ({ commit: { tree: { sha } } });
  assert.equal(await problem(200, holding("a".repeat(40))), undefined);
  assert.match((await problem(200, holding("b".repeat(40))))!, /npm run setup:template -- --apply/);
  assert.match((await problem(404))!, /npm run setup:template -- --apply/);
  for (const p of [problem(500), problem(200, {})]) assert.ok(await p);
  assert.deepEqual([...new Set(asked)], ["https://api.github.com/repos/acme/template/commits/main"]);
});

test("CI checks the template on main only, so a change to the files can merge before it is published", () => {
  const ci = readFileSync(join(ROOT, ".github/workflows/ci.yml"), "utf8");
  const step = ci.split(/\n(?= {6}- )/).find((s) => s.includes("npm run check:template"));
  assert.ok(step);
  assert.match(step, /if: github\.ref == 'refs\/heads\/main'/);
});

test("the console's link to create a project's repository makes it from the template", () => {
  assert.notEqual(TEMPLATE_REPOSITORY, REPOSITORY);
  const todo = (["repository", "starter-files", "main-protected", "gate-app", "records-protected"] as const).map((id) => ({ id, done: false }));
  const html = renderSetup([{ repository: "acme/game", steps: todo }]);
  const link = /data-step="repository".*?href="([^"]+)"/.exec(html)![1]!.replace(/&(amp|#38|#x26);/g, "&");
  const url = new URL(link);
  assert.equal(url.origin + url.pathname, "https://github.com/new");
  const [owner, name] = TEMPLATE_REPOSITORY.split("/");
  assert.deepEqual(Object.fromEntries(url.searchParams), { owner: "acme", name: "game", visibility: "public", template_owner: owner, template_name: name });
});
