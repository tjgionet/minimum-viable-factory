// J-706: front presents an outcome's result to the owner, and to no one else (PRD-007, ADR-0021, ADR-0015).
// The owner's page (GET /) shows renderResults's section after the J-705 status; GET /results answers the results as
// JSON. Both are computed from the same status the page shows, so proof is the proof query's. Without the owner's
// session both are refused and nothing is read. No network.
// Locked once merged: an implementation pull request may not change it (ADR-0005).
//
// The implementation is src/console/front.ts. FrontDeps gains an optional
//   results?: { source: ResultSource }   (tests/J-706/result.test.ts)
// used only when deps.status is set too. Routes:
//   GET /results  200 JSON Results, cache-control no-store. Without deps.status or deps.results: 503 { ok: false,
//                 reason: "results_not_set_up" }. If the status or the results cannot be read: 502 { ok: false,
//                 reason: "results_unavailable" }. Other methods: 405.
//   GET /         the page as before, plus the results section when both are set; if the results cannot be read,
//                 the page still loads, says they are unavailable, and logs one line { fn: "front", outcome: "error",
//                 reason: "results_failed" } that carries no error message.
import { test } from "node:test";
import assert from "node:assert/strict";
import { frontApp } from "../../src/console/front.ts";
import { issueSession, COOKIE_NAME, REASONS } from "../../src/console/session.ts";
import { fixtureState, statusSource, resultSource, T0, REPO, REQ, PR, RELEASE, PREVIEW_ESCAPED } from "./fixture.ts";

const KEY = "k".repeat(16) + "0123456789abcdefghijklmnopqrstuv";
const OWNER_ID = 14298783;
type Head = { statusCode: number; headers: Record<string, string>; cookies?: string[] };

function world(o: { status?: any; results?: any } = {}) {
  const lines: string[] = [];
  const deps: any = {
    config: { ownerId: OWNER_ID, clientId: "Iv1.fixtureclient", repository: "tjgionet/minimum-viable-factory", modelId: "m" },
    secrets: async () => ({ signingKey: KEY, clientSecret: "fixture-client-secret-0123456789" }),
    drafts: { async get() { return undefined; }, async put() {} },
    states: { async consume() { return true; } },
    model: () => { throw new Error("the model is not called"); },
    github: () => { throw new Error("GitHub is not called"); },
    now: () => T0,
    newId: () => "3f2b8c1e-9a4d-4e2f-8b6a-1c2d3e4f5a6b",
    log: (l: string) => void lines.push(l),
  };
  if (o.status !== undefined) deps.status = o.status;
  if (o.results !== undefined) deps.results = o.results;
  return { lines, handle: frontApp(deps) };
}

async function call(w: ReturnType<typeof world>, method: string, path: string, cookies?: string[]) {
  let head: Head | undefined;
  const chunks: string[] = [];
  let opens = 0;
  let ended = false;
  await w.handle({ version: "2.0", rawPath: path, rawQueryString: "", cookies, headers: {}, isBase64Encoded: false, requestContext: { http: { method, path } } },
    (h: Head) => { opens++; head = h; return { write: (c: string) => void chunks.push(c), end: () => void (ended = true) }; });
  assert.equal(opens, 1);
  assert.ok(ended);
  const headers: Record<string, string> = {};
  for (const [k, v] of Object.entries(head!.headers)) headers[k.toLowerCase()] = v;
  return { status: head!.statusCode, headers, body: chunks.join("") };
}

const owner = () => [`${COOKIE_NAME}=${issueSession(KEY, OWNER_ID, T0)}`];
const stranger = () => [`${COOKIE_NAME}=${issueSession(KEY, 999, T0)}`];

async function setUp(over: Parameters<typeof resultSource>[0] = {}) {
  const dir = await fixtureState();
  const stateReads: string[] = [];
  const s = statusSource(dir);
  const counted = { stateFile: async (n: string) => (stateReads.push(n), s.stateFile(n)), actionsRuns: async () => (stateReads.push("actions"), s.actionsRuns()) };
  const r = resultSource(over);
  const w = world({ status: { source: counted, repository: REPO, requiredChecks: REQ }, results: { source: r.source } });
  return { w, r, stateReads };
}

function article(html: string, file: string): string {
  const start = html.indexOf(`<article data-outcome="${file}"`);
  assert.ok(start >= 0, `no article for ${file}`);
  return html.slice(start, html.indexOf("</article>", start) + "</article>".length);
}

test("without the owner's session, the page and /results are refused and nothing is read", async () => {
  for (const cookies of [undefined, stranger()]) {
    for (const path of ["/", "/results"]) {
      const { w, r, stateReads } = await setUp();
      const res = await call(w, "GET", path, cookies);
      assert.equal(res.status, 401, path);
      assert.doesNotMatch(res.body, /data-outcome|id="results"/);
      assert.deepEqual(r.reads, [], path);
      assert.deepEqual(stateReads, [], path);
      assert.equal(JSON.parse(w.lines[0]!).reason, cookies === undefined ? REASONS.noSession : REASONS.notOwner);
    }
  }
});

// The PRD-007 test for J-706, through the page itself.
test("the owner's page shows the delivered outcome's links, and only the unproven job for the other", async () => {
  const { w } = await setUp();
  const r = await call(w, "GET", "/", owner());
  assert.equal(r.status, 200);
  assert.match(r.body, /id="status"/, "the J-705 status is still shown");
  assert.match(r.body, /<section id="results">/);
  const play = article(r.body, "outcomes/play.md");
  assert.match(play, /data-state="delivered"/);
  for (const url of [PR(11), PR(12), RELEASE("v1.0.0"), PREVIEW_ESCAPED]) assert.ok(play.includes(`href="${url}"`), url);
  const extras = article(r.body, "outcomes/extras.md");
  assert.match(extras, /data-state="undelivered"/);
  assert.deepEqual([...extras.matchAll(/data-unproven="([^"]+)"/g)].map((m) => m[1]), ["J-4"]);
  assert.doesNotMatch(extras, /data-change|data-release|data-preview/);

  const csp = r.headers["content-security-policy"] ?? "";
  assert.match(csp, /default-src 'none'/);
  const nonce = csp.match(/script-src 'nonce-([A-Za-z0-9+/=]+)'/)?.[1];
  const scripts = r.body.match(/<script\b[^>]*>/g) ?? [];
  assert.equal(scripts.length, 1, "the results add no script");
  assert.ok(scripts[0]!.includes(`nonce="${nonce}"`));
  assert.doesNotMatch(r.body, /<img|alert\(4\)<\/script>/i);
});

test("the owner's /results is the results as JSON, never cached", async () => {
  const { w } = await setUp();
  const r = await call(w, "GET", "/results", owner());
  assert.equal(r.status, 200);
  assert.match(r.headers["content-type"] ?? "", /^application\/json/);
  assert.equal(r.headers["cache-control"], "no-store");
  const j = JSON.parse(r.body);
  assert.equal(j.repository, REPO);
  assert.deepEqual(j.outcomes.map((o: any) => [o.outcome, o.delivered]), [["outcomes/play.md", true], ["outcomes/extras.md", false], ["outcomes/elsewhere.md", false]]);
  assert.deepEqual(j.outcomes[1].unproven, ["J-4"]);
});

test("/results takes only GET", async () => {
  const { w } = await setUp();
  for (const m of ["POST", "PUT", "DELETE"]) {
    const r = await call(w, m, "/results", owner());
    assert.equal(r.status, 405, m);
    assert.equal(r.headers["allow"], "GET");
  }
});

test("without a results source, or without a status, /results is not set up and the page shows no results", async () => {
  const dir = await fixtureState();
  const r = resultSource();
  for (const w of [world({ status: { source: statusSource(dir), repository: REPO, requiredChecks: REQ } }), world({ results: { source: r.source } })]) {
    const res = await call(w, "GET", "/results", owner());
    assert.equal(res.status, 503);
    assert.deepEqual(JSON.parse(res.body), { ok: false, reason: "results_not_set_up" });
    const page = await call(w, "GET", "/", owner());
    assert.equal(page.status, 200);
    assert.doesNotMatch(page.body, /id="results"|data-outcome/);
  }
  assert.deepEqual(r.reads, []);
});

test("when the results cannot be read, the page says so without the error's text, and /results answers 502", async () => {
  const secretish = "https://raw.githubusercontent.com/acme/widget/main/graph.md answered 500";
  const dir = await fixtureState();
  const failing = { ...resultSource().source, productFile: async () => { throw new Error(secretish); } };
  const v = world({ status: { source: statusSource(dir), repository: REPO, requiredChecks: REQ }, results: { source: failing } });
  const page = await call(v, "GET", "/", owner());
  assert.equal(page.status, 200);
  assert.match(page.body, /id="status"/);
  assert.match(page.body, /<section id="results">[^]*unavailable/i);
  assert.doesNotMatch(page.body, /data-outcome/);
  assert.ok(!page.body.includes(secretish));
  assert.equal(v.lines.length, 1);
  const e = JSON.parse(v.lines[0]!);
  assert.deepEqual([e.fn, e.outcome, e.reason], ["front", "error", "results_failed"]);
  assert.ok(!v.lines[0]!.includes(secretish));

  const res = await call(v, "GET", "/results", owner());
  assert.equal(res.status, 502);
  assert.deepEqual(JSON.parse(res.body), { ok: false, reason: "results_unavailable" });
  assert.ok(!res.body.includes(secretish));
});

test("when the status cannot be read, no result is shown", async () => {
  const broken = { async stateFile() { throw new Error("down"); }, async actionsRuns() { return []; } };
  const r = resultSource();
  const w = world({ status: { source: broken, repository: REPO, requiredChecks: REQ }, results: { source: r.source } });
  const page = await call(w, "GET", "/", owner());
  assert.equal(page.status, 200);
  assert.doesNotMatch(page.body, /data-outcome|data-change|data-release|data-preview/);
  const res = await call(w, "GET", "/results", owner());
  assert.equal(res.status, 502);
  assert.deepEqual(JSON.parse(res.body), { ok: false, reason: "results_unavailable" });
});
