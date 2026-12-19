// J-705: front shows the factory's status to the owner, and to no one else (PRD-007, ADR-0021, ADR-0015).
// GET /status answers the status as JSON; the owner's page (GET /) shows the same status in a section. Without the
// owner's session both are refused with no_session and the records are not read. front holds no GitHub credential:
// the records come through an injected source. No network.
// Locked once merged: an implementation pull request may not change it (ADR-0005).
//
// The implementation is src/console/front.ts. FrontDeps gains an optional
//   status?: { source: StatusSource; repository: string; requiredChecks: CheckType[] }
// (StatusSource and the status's shape: tests/J-705/status.test.ts). Routes:
//   GET /status  200 JSON FactoryStatus, cache-control no-store. Without deps.status: 503 { ok: false, reason:
//                "status_not_set_up" }. If the source fails: 502 { ok: false, reason: "status_unavailable" } and one
//                log line { fn: "front", outcome: "error", reason: "status_failed" } that carries no error message.
//                Other methods: 405.
//   GET /        the page as before, plus renderStatus's section when deps.status is set; if the source fails, the
//                page still loads and says the status is unavailable.
import { test } from "node:test";
import assert from "node:assert/strict";
import { frontApp } from "../../src/console/front.ts";
import { issueSession, COOKIE_NAME, REASONS } from "../../src/console/session.ts";
import { FileGraphStore } from "../../src/store/file.ts";
import { provenJobIds } from "../../src/proof/proven.ts";
import { fixtureState, dirSource, T0, REPO, REQ } from "./fixture.ts";

const KEY = "k".repeat(16) + "0123456789abcdefghijklmnopqrstuv";
const OWNER_ID = 14298783;
type Head = { statusCode: number; headers: Record<string, string>; cookies?: string[] };

function world(status?: { source: any; repository: string; requiredChecks: readonly string[] }) {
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
  if (status !== undefined) deps.status = status;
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

async function setUp() {
  const dir = await fixtureState();
  const d = dirSource(dir);
  const w = world({ source: d.source, repository: REPO, requiredChecks: REQ });
  const proven = new Set(await provenJobIds(await FileGraphStore.open(dir), REQ, T0));
  return { dir, d, w, proven };
}

test("/status without a session is refused with no_session, and the records are not read", async () => {
  const { d, w } = await setUp();
  const r = await call(w, "GET", "/status");
  assert.equal(r.status, 401);
  assert.equal(w.lines.length, 1);
  const e = JSON.parse(w.lines[0]!);
  assert.deepEqual([e.fn, e.outcome, e.reason], ["front", "refused", REASONS.noSession]);
  assert.deepEqual(d.reads, []);
  assert.doesNotMatch(r.body, /J-1|data-job/);
});

test("/status for someone other than the owner is refused, and the records are not read", async () => {
  const { d, w } = await setUp();
  const r = await call(w, "GET", "/status", stranger());
  assert.equal(r.status, 401);
  assert.equal(JSON.parse(w.lines[0]!).reason, REASONS.notOwner);
  assert.deepEqual(d.reads, []);
});

test("the page without a session shows no status, and the records are not read", async () => {
  const { d, w } = await setUp();
  const r = await call(w, "GET", "/");
  assert.equal(r.status, 401);
  assert.doesNotMatch(r.body, /data-job|id="status"/);
  assert.deepEqual(d.reads, []);
});

test("the owner's /status is the status as JSON, its job states the proof query's, never cached", async () => {
  const { w, proven } = await setUp();
  const r = await call(w, "GET", "/status", owner());
  assert.equal(r.status, 200);
  assert.match(r.headers["content-type"] ?? "", /^application\/json/);
  assert.equal(r.headers["cache-control"], "no-store");
  const s = JSON.parse(r.body);
  assert.deepEqual(s.jobs.map((j: any) => j.id), ["J-1", "J-2", "J-3", "J-4", "J-5", "J-6"]);
  for (const j of s.jobs) assert.equal(j.proven, proven.has(j.id), j.id);
  assert.deepEqual(s.frontier, ["J-4", "J-6", "J-2"]);
  assert.deepEqual(s.escalations.map((e: any) => e.id), ["E-3", "E-1"]);
  assert.deepEqual(s.cost, { usd: 1.75, calls: 10, tokens: 3500, runs: 2 });
  assert.equal(s.repository, REPO);
});

// The PRD-007 test for J-705, through the page itself.
test("the owner's page shows each job's state as the proof query decides it, and keeps its CSP", async () => {
  const { w, proven } = await setUp();
  const r = await call(w, "GET", "/", owner());
  assert.equal(r.status, 200);
  const shown = new Map([...r.body.matchAll(/data-job="([^"]+)"[^>]*data-state="(proven|unproven)"/g)].map((m) => [m[1]!, m[2]!]));
  assert.deepEqual([...shown.keys()].sort(), ["J-1", "J-2", "J-3", "J-4", "J-5", "J-6"]);
  for (const [id, state] of shown) assert.equal(state, proven.has(id) ? "proven" : "unproven", id);
  assert.deepEqual([...r.body.matchAll(/data-escalation="([^"]+)"/g)].map((m) => m[1]), ["E-3", "E-1"]);
  assert.match(r.body, /data-cost-usd="1\.75"/);

  const csp = r.headers["content-security-policy"] ?? "";
  assert.match(csp, /default-src 'none'/);
  assert.match(csp, /frame-ancestors 'none'/);
  const nonce = csp.match(/script-src 'nonce-([A-Za-z0-9+/=]+)'/)?.[1];
  assert.ok(nonce && nonce.length >= 16);
  const scripts = r.body.match(/<script\b[^>]*>/g) ?? [];
  assert.equal(scripts.length, 1, "the records add no script");
  for (const tag of scripts) assert.ok(tag.includes(`nonce="${nonce}"`), tag);
  assert.doesNotMatch(r.body, /<img|alert\(2\)<\/script>/i, "record text is escaped on the page");
});

test("/status takes only GET", async () => {
  const { w } = await setUp();
  for (const m of ["POST", "PUT", "DELETE"]) {
    const r = await call(w, m, "/status", owner());
    assert.equal(r.status, 405, m);
    assert.equal(r.headers["allow"], "GET");
  }
});

test("without a status source, /status says it is not set up and the page still loads", async () => {
  const w = world();
  const r = await call(w, "GET", "/status", owner());
  assert.equal(r.status, 503);
  assert.deepEqual(JSON.parse(r.body), { ok: false, reason: "status_not_set_up" });
  const page = await call(w, "GET", "/", owner());
  assert.equal(page.status, 200);
  assert.doesNotMatch(page.body, /data-job/);
});

test("when the records cannot be read, /status says so without the error's text, and the page still loads", async () => {
  const secretish = "https://raw.githubusercontent.com/acme/widget/HEAD/state/nodes.jsonl answered 500";
  const source = { async stateFile() { throw new Error(secretish); }, async actionsRuns() { return []; } };
  const w = world({ source, repository: REPO, requiredChecks: REQ });
  const r = await call(w, "GET", "/status", owner());
  assert.equal(r.status, 502);
  assert.deepEqual(JSON.parse(r.body), { ok: false, reason: "status_unavailable" });
  assert.equal(w.lines.length, 1);
  const e = JSON.parse(w.lines[0]!);
  assert.deepEqual([e.fn, e.outcome, e.reason], ["front", "error", "status_failed"]);
  assert.ok(!w.lines[0]!.includes(secretish));

  const page = await call(w, "GET", "/", owner());
  assert.equal(page.status, 200);
  assert.match(page.body, /id="status"/);
  assert.match(page.body, /unavailable/i);
  assert.doesNotMatch(page.body, /data-job/);
  assert.ok(!page.body.includes(secretish));
});
