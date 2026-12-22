// J-103 with J-109 and J-110: the reviewer's, reviser's, design reviewer's and reporter's reads of a product's main
// send the job's read token when one is given, as the records reads already do (#172, #174).
// Why: unauthenticated reads share GitHub's limit of 60 an hour per runner address and keep failing with 403
// (reviewer run 50961499235 refused reading tictactoe's graph.md).
// No network: fetch is injected. Locked once merged: an implementation pull request may not change it (ADR-0005).
//
// The implementation is src/reviewer/review-run.ts:
//   githubFileReader(fetch, token?)   sends "authorization: Bearer <token>" when token is a non-empty string, else none
//   githubTestsReader(fetch, token?)  the same
// and the CLIs that build them pass RECORDS_READ_TOKEN from their environment.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { githubFileReader, githubTestsReader } from "../../src/reviewer/review-run.ts";

const PRODUCT = "owner/todo-cli";
type Init = { headers?: Record<string, string> };

function recorder(body: () => Response) {
  const seen: Init[] = [];
  const fetch = async (_url: string, init?: Init) => { seen.push(init ?? {}); return body(); };
  return { seen, fetch };
}

test("githubFileReader sends the token as a bearer authorization when given", async () => {
  const r = recorder(() => new Response("text", { status: 200 }));
  assert.equal(await githubFileReader(r.fetch, "tok-123")(PRODUCT, "graph.md"), "text");
  assert.equal(r.seen[0]!.headers?.["authorization"], "Bearer tok-123");
  assert.equal(r.seen[0]!.headers?.["accept"], "application/vnd.github.raw+json");
});

test("githubFileReader sends no authorization without a token, or with an empty one", async () => {
  for (const token of [undefined, ""]) {
    const r = recorder(() => new Response("text", { status: 200 }));
    await githubFileReader(r.fetch, token)(PRODUCT, "graph.md");
    assert.equal(r.seen[0]!.headers?.["authorization"], undefined);
  }
});

test("githubTestsReader sends the token as a bearer authorization when given, and none without", async () => {
  const withToken = recorder(() => new Response(JSON.stringify([{ name: "a.test.ts" }]), { status: 200 }));
  assert.equal(await githubTestsReader(withToken.fetch, "tok-9")(PRODUCT, "J-1"), true);
  assert.equal(withToken.seen[0]!.headers?.["authorization"], "Bearer tok-9");
  const without = recorder(() => new Response("[]", { status: 200 }));
  assert.equal(await githubTestsReader(without.fetch)(PRODUCT, "J-1"), false);
  assert.equal(without.seen[0]!.headers?.["authorization"], undefined);
});

test("the token is never put in the URL", async () => {
  const urls: string[] = [];
  await githubFileReader(async (url: string) => { urls.push(url); return new Response("x", { status: 200 }); }, "tok-secret")(PRODUCT, "graph.md");
  assert.ok(!urls[0]!.includes("tok-secret"));
});

for (const cli of ["src/reviewer/review-cli.ts", "src/reviewer/design-review-cli.ts", "src/reviewer/merge-cli.ts", "src/product-owner/revise-cli.ts"]) {
  test(`${cli} passes RECORDS_READ_TOKEN to every main reader it builds`, () => {
    const text = readFileSync(new URL(`../../${cli}`, import.meta.url), "utf8");
    const calls = [...text.matchAll(/github(?:File|Tests)Reader\([^\n]*/g)].map((m) => m[0]);
    assert.ok(calls.length > 0, `${cli} builds no main reader`);
    for (const call of calls) assert.match(call, /RECORDS_READ_TOKEN/, `${cli}: ${call}`);
  });
}
