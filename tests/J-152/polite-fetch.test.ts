// J-152 (ADR-0033, ADR-0046): CI's deferral check reads each product's public files, one per job since J-140, and
// GitHub answered 429 to unauthenticated reads (factory #427's run, 2026-12-24). The check reads with the workflow's
// own read-only token when it has one, and waits and tries again on a 429, 502, 503 or 504.
//   src/consistency/deferrals.ts politeFetch(fetch, { token?, wait, attempts? = 3 }) -> Fetch: adds
//     "authorization: Bearer <token>" when given; retries those statuses up to attempts in all, waiting 2 s, then 4 s;
//     returns the last answer. productProvenCount takes token? and reads through it.
//   src/consistency/deferrals-cli.ts passes GITHUB_TOKEN; ci.yml's deferral step sets it from github.token.
// Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { politeFetch } from "../../src/consistency/deferrals.ts";

function fake(statuses: number[]) {
  const seen: { url: string; auth?: string }[] = [];
  const fetch = async (url: string, init: any = {}) => {
    seen.push({ url, auth: init.headers?.authorization });
    return new Response("x", { status: statuses[Math.min(seen.length - 1, statuses.length - 1)]! });
  };
  return { seen, fetch };
}

test("it reads with the token when given, and without one otherwise", async () => {
  const f = fake([200]);
  await politeFetch(f.fetch as any, { token: "ghs_x", wait: async () => {} })("https://raw.githubusercontent.com/a/b/HEAD/graph.md", { method: "GET" });
  assert.equal(f.seen[0]!.auth, "Bearer ghs_x");
  const g = fake([200]);
  await politeFetch(g.fetch as any, { wait: async () => {} })("https://raw.githubusercontent.com/a/b/HEAD/graph.md", { method: "GET" });
  assert.equal(g.seen[0]!.auth, undefined);
});

test("a 429 is tried again after a wait, and the last answer is returned after three tries", async () => {
  const waits: number[] = [];
  const ok = fake([429, 503, 200]);
  const r = await politeFetch(ok.fetch as any, { wait: async (ms) => { waits.push(ms); } })("u", { method: "GET" });
  assert.equal(r.status, 200);
  assert.deepEqual(waits, [2000, 4000]);
  const never = fake([429]);
  const r2 = await politeFetch(never.fetch as any, { wait: async () => {} })("u", { method: "GET" });
  assert.equal(r2.status, 429);
  assert.equal(never.seen.length, 3);
  const notFound = fake([404]);
  assert.equal((await politeFetch(notFound.fetch as any, { wait: async () => {} })("u", { method: "GET" })).status, 404);
  assert.equal(notFound.seen.length, 1);
});

test("CI's deferral step reads with the workflow's token", () => {
  const ci = readFileSync(new URL("../../.github/workflows/ci.yml", import.meta.url), "utf8");
  const step = ci.slice(ci.indexOf("Every deferral has been revisited"));
  assert.match(step.slice(0, 300), /GITHUB_TOKEN: \$\{\{ github\.token \}\}/);
  const cli = readFileSync(new URL("../../src/consistency/deferrals-cli.ts", import.meta.url), "utf8");
  assert.match(cli, /GITHUB_TOKEN/);
});
