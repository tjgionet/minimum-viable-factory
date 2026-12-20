// The agent jobs read the product's records through GitHub's API. With no credential, GitHub allows 60 requests an
// hour per runner address, which runners share; live runs 50550458379, 50554261480, 50562692351 and 50565116625 were
// refused with 403 before any model call. The reader now sends the run's own read-only token when given one
// (RECORDS_READ_TOKEN, set from the job's GITHUB_TOKEN, which has contents: read and no write), so reads count
// against the run's much larger limit. It still only reads, and only from api.github.com.
// Locked once merged: an implementation pull request may not change it (ADR-0005).
//
// Implementation: src/store/github-records.ts githubApiCall(fetch, repository, token?), and the three agent CLIs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { githubApiCall } from "../../src/store/github-records.ts";

function capture() {
  const seen: { url: string; init: any }[] = [];
  const fetch = async (url: string, init: any) => { seen.push({ url, init }); return new Response("{}", { status: 200 }); };
  return { seen, fetch };
}

test("given a token, the reader sends it as a bearer credential to api.github.com", async () => {
  const c = capture();
  await githubApiCall(c.fetch as any, "tjgionet/tictactoe", "tok-123")("/git/ref/heads/factory-state");
  assert.equal(c.seen.length, 1);
  assert.equal(c.seen[0]!.url, "https://api.github.com/repos/tjgionet/tictactoe/git/ref/heads/factory-state");
  assert.equal(c.seen[0]!.init.headers.authorization, "Bearer tok-123");
  assert.equal(c.seen[0]!.init.method, "GET");
});

test("with no token, or an empty one, the reader sends no credential", async () => {
  for (const token of [undefined, "", "  "]) {
    const c = capture();
    await githubApiCall(c.fetch as any, "tjgionet/tictactoe", token)("/git/ref/heads/factory-state");
    assert.equal(c.seen[0]!.init.headers.authorization, undefined, JSON.stringify(token));
  }
});

test("with a token it still only reads", () => {
  const call = githubApiCall(capture().fetch as any, "tjgionet/tictactoe", "tok-123");
  assert.throws(() => call("/git/refs", { method: "POST" }), /only reads/);
});

test("the three agent CLIs pass RECORDS_READ_TOKEN to the reader", () => {
  for (const f of ["src/build-job/build-cli.ts", "src/reviewer/review-cli.ts", "src/product-owner/revise-cli.ts"]) {
    const src = readFileSync(f, "utf8");
    assert.match(src, /githubApiCall\([^)]*RECORDS_READ_TOKEN/, f);
  }
});
