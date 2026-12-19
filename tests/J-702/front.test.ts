// J-702 (with J-701 and J-704): the front function's routes (PRD-007, ADR-0021).
// front is the console's one public address. It serves the page, the GitHub sign-in, and the chat, which streams.
// Everything but sign-in needs the owner's session; without one, front refuses with reason no_session (ADR-0015).
// No network, AWS or GitHub calls: every outside service is injected.
// Locked once merged: an implementation pull request may not change it (ADR-0005).
//
// The implementation is src/console/front.ts. It exports:
//   MAX_MESSAGE_BYTES   the largest chat request body front accepts
//   frontApp(deps) -> handle(event, open)
//     deps: { config: { ownerId, clientId, repository, modelId }, secrets() -> Promise<{ signingKey, clientSecret }>,
//             drafts, states, model, github(clientSecret) -> GitHubApi, now() -> Date, newId() -> string, log }
//     event is a Lambda function URL event (payload 2.0). open({ statusCode, headers, cookies? }) starts the response
//     and returns { write(chunk), end() }; handle calls open exactly once, then writes the body, then ends.
// Routes: GET / (the page), GET /signin, GET /callback, POST /chat. Draft IDs are UUIDs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_MESSAGE_BYTES, frontApp } from "../../src/console/front.ts";
import { issueSession, COOKIE_NAME, STATE_COOKIE_NAME, REASONS } from "../../src/console/session.ts";
import { runButton } from "../../src/console/run-link.ts";

const KEY = "k".repeat(16) + "0123456789abcdefghijklmnopqrstuv";
const CLIENT_SECRET = "fixture-client-secret-0123456789";
const OWNER_ID = 14298783;
const REPOSITORY = "tjgionet/minimum-viable-factory";
const CLIENT_ID = "Iv1.fixtureclient";
const MODEL = "arn:aws:bedrock:us-east-1:123456789012:inference-profile/us.anthropic.claude-sonnet-4-6";
const T0 = new Date("2026-12-18T12:00:00Z");
const DRAFT_ID = "3f2b8c1e-9a4d-4e2f-8b6a-1c2d3e4f5a6b";
const ACCESS_TOKEN = "ghu_fixtureAccessToken0123456789";
const CODE = "fixture-oauth-code-5f2b";

type Head = { statusCode: number; headers: Record<string, string>; cookies?: string[] };

function world(o: { githubUserId?: number; turns?: any[][]; gate?: Promise<void> } = {}) {
  const lines: string[] = [];
  const rows = new Map<string, any>();
  const consumed = new Set<string>();
  const modelInputs: any[] = [];
  const events: string[] = [];
  const turns = o.turns ?? [[{ contentBlockDelta: { contentBlockIndex: 0, delta: { text: "Hello " } } }, { contentBlockDelta: { contentBlockIndex: 0, delta: { text: "owner." } } }, { messageStop: { stopReason: "end_turn" } }]];
  const deps = {
    config: { ownerId: OWNER_ID, clientId: CLIENT_ID, repository: REPOSITORY, modelId: MODEL },
    secrets: async () => ({ signingKey: KEY, clientSecret: CLIENT_SECRET }),
    drafts: {
      async get(id: string) { const d = rows.get(id); return d === undefined ? undefined : structuredClone(d); },
      async put(d: any) { rows.set(d.id, structuredClone(d)); },
    },
    states: { async consume(s: string) { if (consumed.has(s)) return false; consumed.add(s); return true; } },
    model: (input: any) => {
      modelInputs.push(input);
      const script = turns[modelInputs.length - 1] ?? [];
      return (async function* () {
        for (const [i, e] of script.entries()) {
          if (i === 1 && o.gate) { events.push("model waiting"); await o.gate; }
          yield e;
        }
        events.push("model done");
      })();
    },
    github: (secret: string) => {
      assert.equal(secret, CLIENT_SECRET);
      return {
        async exchangeCode(code: string) { events.push(`exchange ${code === CODE ? "code" : "other"}`); return ACCESS_TOKEN; },
        async getUser() { return { id: o.githubUserId ?? OWNER_ID, login: "tjgionet" }; },
        async revokeToken() { events.push("revoke"); },
      };
    },
    now: () => T0,
    newId: () => DRAFT_ID,
    log: (l: string) => void lines.push(l),
  };
  return { deps, lines, rows, modelInputs, events, handle: frontApp(deps as any) };
}

async function call(w: ReturnType<typeof world>, event: any) {
  let head: Head | undefined;
  const chunks: string[] = [];
  let ended = false;
  let opens = 0;
  await w.handle(event, (h: Head) => {
    opens++;
    head = h;
    w.events.push(`open ${h.statusCode}`);
    return {
      write: (c: string) => { assert.ok(!ended, "no write after end"); chunks.push(c); w.events.push("write"); },
      end: () => { ended = true; w.events.push("end"); },
    };
  });
  assert.equal(opens, 1, "open is called exactly once");
  assert.ok(ended, "the response is ended");
  const h = head!;
  const lower: Record<string, string> = {};
  for (const [k, v] of Object.entries(h.headers)) lower[k.toLowerCase()] = v;
  return { status: h.statusCode, headers: lower, cookies: h.cookies ?? [], body: chunks.join(""), chunks };
}

function event(method: string, path: string, o: { cookies?: string[]; query?: Record<string, string>; body?: string; contentType?: string; base64?: boolean } = {}) {
  const headers: Record<string, string> = {};
  if (o.contentType) headers["content-type"] = o.contentType;
  const body = o.body === undefined ? undefined : o.base64 ? Buffer.from(o.body).toString("base64") : o.body;
  return {
    version: "2.0",
    rawPath: path,
    rawQueryString: new URLSearchParams(o.query ?? {}).toString(),
    queryStringParameters: o.query,
    cookies: o.cookies,
    headers,
    body,
    isBase64Encoded: o.base64 ?? false,
    requestContext: { http: { method, path } },
  };
}

const ownerCookie = () => `${COOKIE_NAME}=${issueSession(KEY, OWNER_ID, T0)}`;
const chatBody = (o: Record<string, unknown> = { text: "I want a todo app" }) => JSON.stringify(o);

function oneRefusal(lines: string[], reason: string) {
  assert.equal(lines.length, 1, `exactly one log line, got ${JSON.stringify(lines)}`);
  const e = JSON.parse(lines[0]!);
  assert.equal(e.fn, "front");
  assert.equal(e.outcome, "refused");
  assert.equal(e.reason, reason);
}

test("the page without a session is refused with no_session, and offers only the sign-in link", async () => {
  const w = world();
  const r = await call(w, event("GET", "/"));
  assert.equal(r.status, 401);
  oneRefusal(w.lines, REASONS.noSession);
  assert.match(r.body, /href="\/signin"/);
  assert.ok(!r.body.includes(runButton(REPOSITORY)), "no Run button before sign-in");
  assert.doesNotMatch(r.body, /<textarea|\/chat/);
});

test("the owner's page has the Run button and the chat, and cannot be framed, cached or run with outside scripts", async () => {
  const w = world();
  const r = await call(w, event("GET", "/", { cookies: [ownerCookie()] }));
  assert.equal(r.status, 200);
  assert.match(r.headers["content-type"] ?? "", /^text\/html/);
  assert.ok(r.body.includes(runButton(REPOSITORY)), "the Run button links to GitHub's Run page (J-704)");
  assert.match(r.body, /<textarea/);
  assert.equal(r.headers["cache-control"], "no-store");
  const csp = r.headers["content-security-policy"] ?? "";
  assert.match(csp, /default-src 'none'/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.match(csp, /connect-src 'self'/);
  const nonce = csp.match(/script-src 'nonce-([A-Za-z0-9+/=]+)'/)?.[1];
  assert.ok(nonce && nonce.length >= 16, "scripts run only with this response's nonce");
  for (const tag of r.body.match(/<script\b[^>]*>/g) ?? []) assert.ok(tag.includes(`nonce="${nonce}"`), tag);
  assert.equal(w.lines.length, 0, "a served page logs nothing");
  const again = await call(w, event("GET", "/", { cookies: [ownerCookie()] }));
  assert.notEqual(again.headers["content-security-policy"], csp, "a new nonce each time");
});

test("sign-in sends the browser to GitHub with a state bound to it by a cookie", async () => {
  const w = world();
  const r = await call(w, event("GET", "/signin"));
  assert.equal(r.status, 302);
  const to = new URL(r.headers.location ?? "");
  assert.equal(`${to.origin}${to.pathname}`, "https://github.com/login/oauth/authorize");
  assert.equal(to.searchParams.get("client_id"), CLIENT_ID);
  const state = to.searchParams.get("state") ?? "";
  assert.ok(state.length >= 32);
  const cookie = r.cookies.find((c) => c.startsWith(`${STATE_COOKIE_NAME}=`)) ?? "";
  assert.equal(cookie.split(";")[0], `${STATE_COOKIE_NAME}=${state}`);
});

async function signedInVia(w: ReturnType<typeof world>) {
  const start = await call(w, event("GET", "/signin"));
  const state = new URL(start.headers.location!).searchParams.get("state")!;
  return call(w, event("GET", "/callback", { query: { code: CODE, state }, cookies: [`${STATE_COOKIE_NAME}=${state}`] }));
}

// The session cookie is SameSite=Strict. The return from GitHub is a cross-site navigation, and browsers keep a
// Strict cookie off every redirect in it, so a 302 to the page arrived without the session (seen on the first real
// sign-in). Instead the callback answers with a small page that moves to the page itself: a same-site navigation,
// which carries the cookie.
test("the owner coming back from GitHub gets a session and a page that moves on to the console; the state cookie is cleared", async () => {
  const w = world();
  const r = await signedInVia(w);
  assert.equal(r.status, 200, "not a redirect: a Strict cookie would be held back from it");
  assert.equal(r.headers.location, undefined);
  assert.match(r.headers["content-type"] ?? "", /^text\/html/);
  assert.match(r.body, /<meta http-equiv="refresh" content="0;\s*url=\/"\s*\/?>/i, "it moves to the page by itself");
  assert.match(r.body, /<a href="\/">/, "and has a link, in case it does not");
  assert.doesNotMatch(r.body, /<script\b/i);
  assert.equal(r.headers["cache-control"], "no-store");
  assert.equal(r.headers["referrer-policy"], "no-referrer", "the code in this address is not passed on");
  const session = r.cookies.find((c) => c.startsWith(`${COOKIE_NAME}=`)) ?? "";
  assert.match(session, /HttpOnly/);
  const cleared = r.cookies.find((c) => c.startsWith(`${STATE_COOKIE_NAME}=`)) ?? "";
  assert.match(cleared, /Max-Age=0/);
  assert.ok(w.events.includes("revoke"), "the GitHub user token is revoked (J-704)");
  const page = await call(w, event("GET", "/", { cookies: [session.split(";")[0]!] }));
  assert.equal(page.status, 200);
});

test("someone else coming back from GitHub gets no session", async () => {
  const w = world({ githubUserId: 999 });
  const r = await signedInVia(w);
  assert.equal(r.status, 401);
  assert.ok(!r.cookies.some((c) => c.startsWith(`${COOKIE_NAME}=`)));
  oneRefusal(w.lines, REASONS.notOwner);
});

test("a callback with no matching state cookie is refused before GitHub is called", async () => {
  const w = world();
  const r = await call(w, event("GET", "/callback", { query: { code: CODE, state: "x".repeat(40) } }));
  assert.equal(r.status, 401);
  oneRefusal(w.lines, REASONS.badState);
  assert.ok(!w.events.some((e) => e.startsWith("exchange")));
});

test("chat without a session is refused with no_session, before the model is called", async () => {
  const w = world();
  const r = await call(w, event("POST", "/chat", { body: chatBody(), contentType: "application/json" }));
  assert.equal(r.status, 401);
  oneRefusal(w.lines, REASONS.noSession);
  assert.equal(w.modelInputs.length, 0);
});

test("the owner's chat streams: the first words are written while the model is still writing", async () => {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const w = world({ gate });
  const done = call(w, event("POST", "/chat", { cookies: [ownerCookie()], body: chatBody(), contentType: "application/json" }));
  for (let i = 0; i < 50 && !w.events.includes("model waiting"); i++) await new Promise((r) => setImmediate(r));
  assert.deepEqual(w.events, ["open 200", "write", "model waiting"], "headers and the first words went out before the reply was complete");
  release();
  const r = await done;
  assert.equal(r.body, "Hello owner.");
  assert.match(r.headers["content-type"] ?? "", /^text\/plain/);
  assert.equal(r.headers["x-draft-id"], DRAFT_ID);
  assert.equal(r.headers["cache-control"], "no-store");
  assert.equal(w.modelInputs[0].modelId, MODEL);
  assert.deepEqual(w.rows.get(DRAFT_ID).conversation.map((t: any) => t.text), ["I want a todo app", "Hello owner."]);
});

test("the next message continues its draft", async () => {
  const w = world();
  await call(w, event("POST", "/chat", { cookies: [ownerCookie()], body: chatBody(), contentType: "application/json" }));
  const r = await call(w, event("POST", "/chat", { cookies: [ownerCookie()], body: chatBody({ draftId: DRAFT_ID, text: "Lists" }), contentType: "application/json", base64: true }));
  assert.equal(r.status, 200);
  assert.equal(r.headers["x-draft-id"], DRAFT_ID);
  assert.deepEqual(w.modelInputs[1].messages.map((m: any) => m.role), ["user", "assistant", "user"]);
});

test("chat accepts only a JSON body, so a cross-site form cannot post to it", async () => {
  for (const contentType of ["text/plain", "application/x-www-form-urlencoded", "multipart/form-data; boundary=x", ""]) {
    const w = world();
    const r = await call(w, event("POST", "/chat", { cookies: [ownerCookie()], body: chatBody(), contentType }));
    assert.equal(r.status, 415, contentType);
    assert.equal(w.modelInputs.length, 0);
  }
});

test("a chat request that is not { text, draftId? } is refused before the model is called", async () => {
  for (const body of ["not json", "[]", chatBody({}), chatBody({ text: "" }), chatBody({ text: 7 }), chatBody({ text: "hi", draftId: "../x" }), chatBody({ text: "hi", draftId: 5 })]) {
    const w = world();
    const r = await call(w, event("POST", "/chat", { cookies: [ownerCookie()], body, contentType: "application/json" }));
    assert.equal(r.status, 400, body);
    assert.equal(w.modelInputs.length, 0);
  }
});

test("a chat request over MAX_MESSAGE_BYTES is refused before the model is called", async () => {
  assert.ok(MAX_MESSAGE_BYTES >= 4096 && MAX_MESSAGE_BYTES <= 65536);
  const w = world();
  const r = await call(w, event("POST", "/chat", { cookies: [ownerCookie()], body: chatBody({ text: "x".repeat(MAX_MESSAGE_BYTES) }), contentType: "application/json" }));
  assert.equal(r.status, 413);
  assert.equal(w.modelInputs.length, 0);
});

test("an unknown draft is refused", async () => {
  const w = world();
  const r = await call(w, event("POST", "/chat", { cookies: [ownerCookie()], body: chatBody({ draftId: DRAFT_ID, text: "hi" }), contentType: "application/json" }));
  assert.equal(r.status, 404);
  assert.equal(w.modelInputs.length, 0);
});

test("other methods and paths are refused: without a session as no_session, with one as not found", async () => {
  const anon = world();
  assert.equal((await call(anon, event("GET", "/admin"))).status, 401);
  oneRefusal(anon.lines, REASONS.noSession);
  const w = world();
  assert.equal((await call(w, event("GET", "/admin", { cookies: [ownerCookie()] }))).status, 404);
  assert.equal((await call(w, event("GET", "/chat", { cookies: [ownerCookie()] }))).status, 405);
  assert.equal((await call(w, event("DELETE", "/", { cookies: [ownerCookie()] }))).status, 405);
});

test("no log line carries a session, code, state or GitHub token", async () => {
  const w = world({ githubUserId: 999 });
  await signedInVia(w);
  await call(w, event("GET", "/", { cookies: [`${COOKIE_NAME}=forged.value`] }));
  await call(w, event("POST", "/chat", { cookies: [ownerCookie()], body: chatBody(), contentType: "application/json" }));
  const all = w.lines.join("\n");
  for (const secret of [CODE, ACCESS_TOKEN, KEY, CLIENT_SECRET, issueSession(KEY, OWNER_ID, T0), "forged.value"]) {
    assert.ok(!all.includes(secret), `no line holds ${secret.slice(0, 8)}…`);
  }
});
