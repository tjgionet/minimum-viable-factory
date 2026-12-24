// J-142 (ADR-0045 point 7), the posting the owner chose on 2026-12-24 (option a: the gate app may write checks): the
// gate posts the proof verdict as a check named `proof` on the product commit the verdict was read for.
//   src/gate/proof-post.ts
//     proofCheckRun(verdict, sha) -> the check run's body: name "proof", head_sha, status "completed", conclusion
//       "success" when green and "failure" otherwise; output.title says green or how many items, output.summary lists
//       them, one per line, cut to GitHub's 65535 characters.
//     proofPoster(app).post(repository, sha, verdict) -> { status: "posted"; url } | { status: "refused"; detail }:
//       one POST to /repos/<product>/check-runs, with a token limited to that one repository and to checks: write and
//       contents: read (the gate's job writer keeps checks: read, J-106). A 403 is refused with a detail naming the
//       permission, so a missing grant reads as that and not as a crash.
//   .github/workflows/product-main-evidence.yml posts it after recording main; ci.yml has a `proof` job on the
//   factory, green only when the tests job (which runs every ADR criterion's tests, J-143) succeeded.
// Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { readFileSync } from "node:fs";
import { proofCheckRun, proofPoster } from "../../src/gate/proof-post.ts";

const SHA = "b".repeat(40);
const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const KEY = privateKey.export({ type: "pkcs1", format: "pem" }).toString();

test("the check run says green, or lists what is not", () => {
  const green = proofCheckRun({ green: true, summary: [] }, SHA);
  assert.equal(green.name, "proof");
  assert.equal(green.head_sha, SHA);
  assert.equal(green.status, "completed");
  assert.equal(green.conclusion, "success");
  assert.match(green.output.title, /green/);
  const red = proofCheckRun({ green: false, summary: ["PRD-005-C2 is not proven: no test names it", "PRD-003#8 is unserved"] }, SHA);
  assert.equal(red.conclusion, "failure");
  assert.match(red.output.title, /2 item/);
  assert.match(red.output.summary, /PRD-005-C2 is not proven/);
  assert.match(red.output.summary, /PRD-003#8 is unserved/);
  const long = proofCheckRun({ green: false, summary: Array.from({ length: 5000 }, (_, i) => `PRD-${i}-C1 is not proven: no test names it`) }, SHA);
  assert.ok(long.output.summary.length <= 65535);
});

function github(status: number) {
  const calls: { method: string; path: string; body: any; auth: string }[] = [];
  const fetch = async (url: string, init: any = {}) => {
    const u = new URL(url);
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ method: init.method ?? "GET", path: u.pathname, body, auth: init.headers?.authorization ?? "" });
    const json = (s: number, b: unknown) => new Response(JSON.stringify(b), { status: s, headers: { "content-type": "application/json" } });
    if (u.pathname === "/repos/tjgionet/tictactoe/installation") return json(200, { id: 7 });
    if (u.pathname === "/app/installations/7/access_tokens") return json(201, { token: "ghs_x" });
    if (u.pathname === "/repos/tjgionet/tictactoe/check-runs" && init.method === "POST") {
      return status === 201 ? json(201, { html_url: "https://github.com/tjgionet/tictactoe/runs/1" }) : json(status, { message: "Resource not accessible by integration" });
    }
    return json(404, {});
  };
  return { calls, fetch };
}
const app = (fetch: any) => ({ fetch, appId: 1, privateKey: KEY, factoryRepository: "tjgionet/minimum-viable-factory", now: () => new Date() });

test("the gate posts it with a token limited to the product and to writing checks", async () => {
  const g = github(201);
  const r = await proofPoster(app(g.fetch)).post("tjgionet/tictactoe", SHA, { green: false, summary: ["PRD-003#8 is unserved"] });
  assert.deepEqual(r, { status: "posted", url: "https://github.com/tjgionet/tictactoe/runs/1" });
  const tokens = g.calls.filter((c) => c.path.endsWith("/access_tokens"));
  assert.equal(tokens.length, 1);
  assert.deepEqual(tokens[0]!.body, { repositories: ["tictactoe"], permissions: { checks: "write", contents: "read" } });
  const posts = g.calls.filter((c) => c.method === "POST" && c.path.endsWith("/check-runs"));
  assert.equal(posts.length, 1);
  assert.equal(posts[0]!.auth, "Bearer ghs_x");
  assert.equal(posts[0]!.body.name, "proof");
  assert.equal(posts[0]!.body.conclusion, "failure");
});

test("a missing permission is refused with a detail that names it", async () => {
  const r = await proofPoster(app(github(403).fetch)).post("tjgionet/tictactoe", SHA, { green: true, summary: [] });
  assert.equal(r.status, "refused");
  assert.match((r as { detail: string }).detail, /checks: write/);
});

test("a bad sha or repository is refused before any call", async () => {
  const g = github(201);
  await assert.rejects(proofPoster(app(g.fetch)).post("tjgionet/tictactoe", "nope", { green: true, summary: [] }), /sha/);
  await assert.rejects(proofPoster(app(g.fetch)).post("not a repo", SHA, { green: true, summary: [] }), /repository/);
  assert.equal(g.calls.length, 0);
});

test("main's evidence sweep posts it, and the factory has a proof job that needs the tests", () => {
  const sweep = readFileSync(new URL("../../.github/workflows/product-main-evidence.yml", import.meta.url), "utf8");
  assert.match(sweep, /node src\/gate\/proof-post-cli\.ts/);
  const ci = readFileSync(new URL("../../.github/workflows/ci.yml", import.meta.url), "utf8");
  assert.match(ci, /\n  proof:\n/);
  assert.match(ci, /needs: test/);
  assert.match(ci, /needs\.test\.result/);
});
