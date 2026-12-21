// J-112: the files changed on a product's main since a commit, from GitHub's compare API (read-only).
//   src/store/github-compare.ts
//     githubChangedSince(call: RepoCall, head: string) -> ChangedSince
//       GET /compare/<commit>...<head>; the answer is every file's filename and, for a rename, its previous_filename.
//       It answers undefined, never a guess, when: the commit is not a hexadecimal SHA (no request is made); GitHub
//       does not answer 200; the answer has no files list; the list holds 300 files or more (GitHub cuts it there);
//       or head is behind the commit.
// No network calls: GitHub is faked. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { githubChangedSince } from "../../src/store/github-compare.ts";
import { githubApiCall } from "../../src/store/github-records.ts";

const REPO = "tjgionet/tictactoe";
const C1 = "a".repeat(40);

function fake(answer: { status?: number; body?: unknown }) {
  const urls: string[] = [];
  const fetch = async (url: string, init?: any) => {
    urls.push(url);
    assert.equal(init?.method ?? "GET", "GET");
    return new Response(JSON.stringify(answer.body ?? {}), { status: answer.status ?? 200, headers: { "content-type": "application/json" } });
  };
  return { call: githubApiCall(fetch as any, REPO), urls };
}

test("the files changed since a commit, renamed files under both names", async () => {
  const f = fake({ body: { status: "ahead", files: [{ filename: "src/a.ts" }, { filename: "src/b.ts", previous_filename: "src/old.ts" }] } });
  const files = await githubChangedSince(f.call, "main")(C1);
  assert.deepEqual([...(files ?? [])].sort(), ["src/a.ts", "src/b.ts", "src/old.ts"]);
  assert.deepEqual(f.urls, [`https://api.github.com/repos/${REPO}/compare/${C1}...main`]);

  const same = await githubChangedSince(fake({ body: { status: "identical", files: [] } }).call, "main")(C1);
  assert.deepEqual(same, []);
});

test("anything that cannot be told is undefined", async () => {
  const bad = fake({ body: { status: "ahead", files: [] } });
  for (const c of ["../x", "main", "", "a".repeat(41), "A".repeat(40) + "/"]) assert.equal(await githubChangedSince(bad.call, "main")(c), undefined, c);
  assert.deepEqual(bad.urls, [], "no request for a commit that is not a SHA");

  for (const answer of [
    { status: 404, body: { message: "Not Found" } },
    { status: 500 },
    { body: { status: "ahead" } },
    { body: { status: "ahead", files: "src/a.ts" } },
    { body: { status: "ahead", files: Array.from({ length: 300 }, (_, i) => ({ filename: `src/f${i}.ts` })) } },
    { body: { status: "behind", files: [] } },
  ]) {
    assert.equal(await githubChangedSince(fake(answer).call, "main")(C1), undefined, JSON.stringify(answer).slice(0, 80));
  }
});
