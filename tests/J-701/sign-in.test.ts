// J-701: Only the owner can sign in (PRD-007, ADR-0021 point 2, ADR-0015 point 4).
// Sign-in goes through the GitHub App. A session is issued only when the GitHub user's numeric ID equals the
// configured owner ID: logins can be renamed and reused, numeric IDs cannot. Sessions are short-lived and signed
// with the stack's signing key. Every function (front and pusher) refuses a request without a valid session and
// logs one structured line with a reason code, never a token, cookie, code or session value.
// No network, AWS or GitHub calls: GitHub's API and the clock are injected.
// Locked once merged: an implementation pull request may not change it (ADR-0005).
//
// The implementation is src/console/session.ts. It exports:
//   REASONS                    the reason codes, defined in code (ADR-0015 point 4)
//   SESSION_TTL_SECONDS        how long a session lasts
//   COOKIE_NAME                the session cookie's name
//   issueSession(key, userId, now) -> token            signs { sub, iat, exp } with HMAC-SHA256
//   verifySession(key, token, now) -> { ok: true, userId } | { ok: false, reason }
//   sessionCookie(token) -> Set-Cookie header value
//   STATE_COOKIE_NAME, STATE_TTL_SECONDS
//   startSignIn(key, now) -> { state, cookie }          the OAuth state for GitHub's redirect, and the cookie that binds it
//                                                        to this browser (RFC 6749 section 10.12)
//   completeSignIn({ code, state, stateCookie, states, ownerId, signingKey, now, github, log })
//     -> Promise<{ ok: true, token, cookie } | { ok: false, reason }>
//     state is the redirect's state parameter, stateCookie the state cookie's value, and states.consume(state)
//     resolves true the first time a state is used and false after, so each state works once.
//   guard(fn, event, { signingKey, ownerId, now, log }) -> { ok: true, userId } | { ok: false, response }
// guard reads front's session from a function URL event's cookies, and pusher's from the event's `session` field,
// which front's approval handler passes on.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  REASONS,
  SESSION_TTL_SECONDS,
  COOKIE_NAME,
  issueSession,
  verifySession,
  sessionCookie,
  completeSignIn,
  guard,
  startSignIn,
  STATE_COOKIE_NAME,
  STATE_TTL_SECONDS,
} from "../../src/console/session.ts";

const KEY = "k".repeat(16) + "0123456789abcdefghijklmnopqrstuv"; // 48 characters, like the generated signing key
const OTHER_KEY = "x".repeat(48);
const OWNER_ID = 14298783;
const OWNER_LOGIN = "tjgionet";
const T0 = new Date("2026-12-18T12:00:00Z");
const later = (seconds: number) => new Date(T0.getTime() + seconds * 1000);

const ACCESS_TOKEN = "ghu_fixtureAccessToken0123456789";
const CODE = "fixture-oauth-code-5f2b";

// A fixture of GitHub's API: exchanging the sign-in code, then reading who signed in.
function fakeGitHub(user: { id: number; login: string } | Error) {
  const calls: string[] = [];
  return {
    calls,
    async exchangeCode(code: string): Promise<string> {
      calls.push(`exchange ${code}`);
      if (user instanceof Error) throw user;
      return ACCESS_TOKEN;
    },
    async getUser(accessToken: string): Promise<{ id: number; login: string }> {
      calls.push(`user ${accessToken === ACCESS_TOKEN ? "token" : "other"}`);
      if (user instanceof Error) throw user;
      return user;
    },
  };
}

function capture() {
  const lines: string[] = [];
  return { lines, log: (line: string) => void lines.push(line) };
}

// One structured line: JSON with the function, the outcome and a reason code from REASONS.
function oneRefusal(lines: string[], fn: string, reason: string) {
  assert.equal(lines.length, 1, `exactly one log line, got ${JSON.stringify(lines)}`);
  const entry = JSON.parse(lines[0]!);
  assert.equal(entry.fn, fn);
  assert.equal(entry.outcome, "refused");
  assert.equal(entry.reason, reason);
  return entry;
}

function noSecretsIn(line: string, ...secrets: string[]) {
  for (const s of [KEY, OTHER_KEY, ACCESS_TOKEN, CODE, ...secrets]) {
    for (const piece of [s, ...s.split(".").filter((p) => p.length >= 8)]) {
      assert.ok(!line.includes(piece), `the log line carries no secret or session value: ${line}`);
    }
  }
}

const frontEvent = (token?: string) => ({
  rawPath: "/",
  headers: { "user-agent": "test" },
  cookies: token === undefined ? ["theme=dark"] : ["theme=dark", `${COOKIE_NAME}=${token}`],
});
const pusherEvent = (token?: string) => (token === undefined ? { draftId: "d1", hash: "h" } : { draftId: "d1", hash: "h", session: token });
const EVENTS = { front: frontEvent, pusher: pusherEvent } as const;

const b64url = (s: string) => Buffer.from(s).toString("base64url");
const fromB64url = (s: string) => Buffer.from(s, "base64url").toString("utf8");

// A fixture of the store that makes each state usable once.
function stateStore() {
  const used = new Set<string>();
  return {
    used,
    async consume(state: string): Promise<boolean> {
      if (used.has(state)) return false;
      used.add(state);
      return true;
    },
  };
}

const cookieValue = (setCookie: string) => setCookie.split(";")[0]!.slice(setCookie.indexOf("=") + 1);

// A sign-in this browser started: the state GitHub hands back equals the one in its state cookie.
function startedHere(now = T0) {
  const { state, cookie } = startSignIn(KEY, now);
  return { state, stateCookie: cookieValue(cookie), states: stateStore() };
}

test("the reason codes are defined in code, one per kind of refusal", () => {
  assert.equal(REASONS.noSession, "no_session");
  assert.equal(REASONS.expiredSession, "expired_session");
  assert.equal(REASONS.badSignature, "bad_signature");
  assert.equal(REASONS.notOwner, "not_owner");
  assert.equal(REASONS.signInFailed, "sign_in_failed");
  assert.equal(REASONS.badState, "bad_state");
  assert.equal(new Set(Object.values(REASONS)).size, Object.values(REASONS).length, "codes are distinct");
});

test("sessions are short-lived: an hour at most, and each token says when it expires", () => {
  assert.ok(Number.isInteger(SESSION_TTL_SECONDS) && SESSION_TTL_SECONDS > 0);
  assert.ok(SESSION_TTL_SECONDS <= 3600, `a session lasts at most an hour, not ${SESSION_TTL_SECONDS}s`);
  const token = issueSession(KEY, OWNER_ID, T0);
  const payload = JSON.parse(fromB64url(token.split(".")[0]!));
  assert.equal(payload.sub, OWNER_ID);
  assert.equal(payload.exp - payload.iat, SESSION_TTL_SECONDS);
  assert.equal(payload.iat, Math.floor(T0.getTime() / 1000));
});

test("a session the stack signed is valid until it expires, and not after", () => {
  const token = issueSession(KEY, OWNER_ID, T0);
  assert.deepEqual(verifySession(KEY, token, later(SESSION_TTL_SECONDS - 1)), { ok: true, userId: OWNER_ID });
  assert.deepEqual(verifySession(KEY, token, later(SESSION_TTL_SECONDS)), { ok: false, reason: "expired_session" });
  assert.deepEqual(verifySession(KEY, token, later(SESSION_TTL_SECONDS + 86400)), { ok: false, reason: "expired_session" });
});

test("a forged session is refused: another key, a changed payload, a made-up signature, or no signature", () => {
  const token = issueSession(KEY, OWNER_ID, T0);
  const [payload, signature] = token.split(".") as [string, string];
  const longer = b64url(JSON.stringify({ ...JSON.parse(fromB64url(payload)), exp: 9999999999 }));
  const forged = [
    issueSession(OTHER_KEY, OWNER_ID, T0),
    `${longer}.${signature}`,
    `${payload}.${b64url("not the signature")}`,
    `${payload}.${signature.slice(0, -2)}`,
    `${payload}.`,
    payload,
    "",
    "a.b.c",
    "%%%.%%%",
  ];
  for (const f of forged) {
    assert.deepEqual(verifySession(KEY, f, later(1)), { ok: false, reason: "bad_signature" }, `refused: ${JSON.stringify(f)}`);
  }
});

test("a forged session is refused as forged even when its claimed expiry has passed", () => {
  // The signature is checked before anything the token claims is believed.
  const stale = issueSession(OTHER_KEY, OWNER_ID, T0);
  assert.deepEqual(verifySession(KEY, stale, later(SESSION_TTL_SECONDS + 10)), { ok: false, reason: "bad_signature" });
});

test("the signature check uses a constant-time comparison", () => {
  const src = readFileSync(new URL("../../src/console/session.ts", import.meta.url), "utf8");
  assert.match(src, /timingSafeEqual\(/, "signatures are compared by calling crypto.timingSafeEqual, not just importing it");
  assert.match(src, /createHmac\(\s*["']sha256["']/, "sessions are signed with HMAC-SHA256");
});

test("a signing key shorter than 32 characters is refused before anything is signed or checked", () => {
  assert.throws(() => issueSession("short", OWNER_ID, T0), /key/i);
  assert.throws(() => verifySession("short", "a.b", T0), /key/i);
});

test("the session cookie cannot be read by scripts, travels only over HTTPS, and is not sent cross-site", () => {
  const token = issueSession(KEY, OWNER_ID, T0);
  const cookie = sessionCookie(token);
  const [first, ...attrs] = cookie.split(";").map((s) => s.trim());
  assert.equal(first, `${COOKIE_NAME}=${token}`);
  const lower = attrs.map((a) => a.toLowerCase());
  assert.ok(lower.includes("httponly"));
  assert.ok(lower.includes("secure"));
  assert.ok(lower.includes("samesite=strict"));
  assert.ok(lower.includes("path=/"));
  assert.ok(lower.includes(`max-age=${SESSION_TTL_SECONDS}`), "the cookie expires with the session");
  assert.ok(!lower.some((a) => a.startsWith("domain=")), "no Domain attribute, so only the console's own host gets it");
});

test("the owner signing in through the GitHub App gets a session for their numeric ID", async () => {
  const github = fakeGitHub({ id: OWNER_ID, login: OWNER_LOGIN });
  const { lines, log } = capture();
  const result = await completeSignIn({ ...startedHere(), code: CODE, ownerId: OWNER_ID, signingKey: KEY, now: T0, github, log });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.deepEqual(verifySession(KEY, result.token, later(1)), { ok: true, userId: OWNER_ID });
  assert.equal(result.cookie, sessionCookie(result.token));
  assert.deepEqual(github.calls, [`exchange ${CODE}`, "user token"]);
  assert.ok(!fromB64url(result.token.split(".")[0]!).includes(ACCESS_TOKEN), "the GitHub access token is not put in the session");
  for (const line of lines) noSecretsIn(line, result.token);
});

test("another GitHub user signing in gets no session", async () => {
  const { lines, log } = capture();
  const result = await completeSignIn({
    ...startedHere(), code: CODE, ownerId: OWNER_ID, signingKey: KEY, now: T0, github: fakeGitHub({ id: 583231, login: "octocat" }), log,
  });
  assert.deepEqual(result, { ok: false, reason: "not_owner" });
  oneRefusal(lines, "front", "not_owner");
  noSecretsIn(lines[0]!);
});

test("a user who has the owner's login but another numeric ID gets no session", async () => {
  // A renamed or recycled login must not get in: only the numeric ID counts.
  const { lines, log } = capture();
  const result = await completeSignIn({
    ...startedHere(), code: CODE, ownerId: OWNER_ID, signingKey: KEY, now: T0, github: fakeGitHub({ id: OWNER_ID + 1, login: OWNER_LOGIN }), log,
  });
  assert.deepEqual(result, { ok: false, reason: "not_owner" });
  oneRefusal(lines, "front", "not_owner");
});

test("an ID that only looks like the owner's, as a string, gets no session", async () => {
  const { log } = capture();
  const result = await completeSignIn({
    ...startedHere(), code: CODE, ownerId: OWNER_ID, signingKey: KEY, now: T0, github: fakeGitHub({ id: String(OWNER_ID) as unknown as number, login: OWNER_LOGIN }), log,
  });
  assert.deepEqual(result, { ok: false, reason: "not_owner" });
});

test("a sign-in that GitHub refuses gets no session, and the line carries no code or token", async () => {
  const { lines, log } = capture();
  const result = await completeSignIn({
    ...startedHere(), code: CODE, ownerId: OWNER_ID, signingKey: KEY, now: T0, github: fakeGitHub(new Error(`bad_verification_code ${CODE}`)), log,
  });
  assert.deepEqual(result, { ok: false, reason: "sign_in_failed" });
  oneRefusal(lines, "front", "sign_in_failed");
  noSecretsIn(lines[0]!);
});

// The OAuth state ties GitHub's redirect to the browser that started the sign-in, so nobody can make the owner's
// browser finish a sign-in someone else started (login CSRF, RFC 6749 section 10.12).
async function refusedForState(args: Record<string, unknown>, ...secrets: string[]) {
  const github = fakeGitHub({ id: OWNER_ID, login: OWNER_LOGIN });
  const { lines, log } = capture();
  const result = await completeSignIn({ code: CODE, ownerId: OWNER_ID, signingKey: KEY, now: T0, github, log, ...args } as any);
  assert.deepEqual(result, { ok: false, reason: "bad_state" });
  assert.deepEqual(github.calls, [], "GitHub is not called: the code is never exchanged");
  oneRefusal(lines, "front", "bad_state");
  noSecretsIn(lines[0]!, ...secrets);
}

test("the state cookie cannot be read by scripts, travels only over HTTPS, and lasts minutes", () => {
  const { state, cookie } = startSignIn(KEY, T0);
  const [first, ...attrs] = cookie.split(";").map((s) => s.trim());
  assert.equal(first, `${STATE_COOKIE_NAME}=${state}`);
  assert.notEqual(STATE_COOKIE_NAME, COOKIE_NAME);
  const lower = attrs.map((a) => a.toLowerCase());
  assert.ok(lower.includes("httponly"));
  assert.ok(lower.includes("secure"));
  // GitHub's redirect back is a top-level navigation from another site: Lax sends the cookie on it, Strict would not.
  assert.ok(lower.includes("samesite=lax"));
  assert.ok(lower.includes("path=/"));
  assert.ok(STATE_TTL_SECONDS > 0 && STATE_TTL_SECONDS <= 600, "a sign-in must finish within ten minutes");
  assert.ok(lower.includes(`max-age=${STATE_TTL_SECONDS}`));
  assert.ok(!lower.some((a) => a.startsWith("domain=")));
});

test("each sign-in gets a new, unguessable state", () => {
  const states = new Set(Array.from({ length: 20 }, () => startSignIn(KEY, T0).state));
  assert.equal(states.size, 20);
  for (const st of states) assert.ok(st.length >= 32, "at least 32 characters");
});

test("a sign-in with no state, or no state cookie, is refused before GitHub is called", async () => {
  const here = startedHere();
  await refusedForState({ ...here, state: undefined });
  await refusedForState({ ...here, state: "" });
  await refusedForState({ ...startedHere(), stateCookie: undefined });
});

test("a state that does not match this browser's state cookie is refused (someone else's sign-in)", async () => {
  // The attacker starts a sign-in, so their state is genuine, but the owner's browser holds its own cookie.
  const attacker = startSignIn(KEY, T0);
  const owner = startedHere();
  await refusedForState({ ...owner, state: attacker.state }, attacker.state, owner.state);
  // A parameter of another length is refused, not thrown on.
  await refusedForState({ ...startedHere(), state: `${owner.state}x` }, owner.state);
  await refusedForState({ ...startedHere(), state: owner.state.slice(0, 10) }, owner.state);
});

test("a state the stack did not sign is refused, even when cookie and parameter agree", async () => {
  const forged = startSignIn(OTHER_KEY, T0);
  await refusedForState({ state: forged.state, stateCookie: cookieValue(forged.cookie), states: stateStore() }, forged.state);
  const [head] = startSignIn(KEY, T0).state.split(".");
  const madeUp = `${head}.${b64url("not a signature")}`;
  await refusedForState({ state: madeUp, stateCookie: madeUp, states: stateStore() }, madeUp);
});

test("an expired state is refused", async () => {
  const old = startedHere(later(-(STATE_TTL_SECONDS + 1)));
  await refusedForState(old, old.state);
});

test("a state works once: the same redirect replayed is refused", async () => {
  const here = startedHere();
  const first = await completeSignIn({
    ...here, code: CODE, ownerId: OWNER_ID, signingKey: KEY, now: T0, github: fakeGitHub({ id: OWNER_ID, login: OWNER_LOGIN }), log: () => {},
  });
  assert.equal(first.ok, true);
  await refusedForState(here, here.state);
});

test("the state is checked and used up before the code is exchanged", async () => {
  const order: string[] = [];
  const here = startedHere();
  const github = fakeGitHub({ id: OWNER_ID, login: OWNER_LOGIN });
  const states = { async consume(st: string) { order.push("consume"); return here.states.consume(st); } };
  const wrapped = {
    async exchangeCode(c: string) { order.push("exchange"); return github.exchangeCode(c); },
    getUser: github.getUser,
  };
  const result = await completeSignIn({ ...here, states, code: CODE, ownerId: OWNER_ID, signingKey: KEY, now: T0, github: wrapped, log: () => {} });
  assert.equal(result.ok, true);
  assert.deepEqual(order, ["consume", "exchange"]);
});

for (const fn of ["front", "pusher"] as const) {
  const event = EVENTS[fn];
  const opts = (log: (l: string) => void, now = later(60)) => ({ signingKey: KEY, ownerId: OWNER_ID, now, log });

  test(`${fn} accepts the owner's valid session and logs nothing`, () => {
    const { lines, log } = capture();
    const token = issueSession(KEY, OWNER_ID, T0);
    assert.deepEqual(guard(fn, event(token), opts(log)), { ok: true, userId: OWNER_ID });
    assert.deepEqual(lines, []);
  });

  const cases: Array<[string, () => string | undefined, string, (() => Date) | undefined]> = [
    ["no session", () => undefined, "no_session", undefined],
    ["an expired session", () => issueSession(KEY, OWNER_ID, T0), "expired_session", () => later(SESSION_TTL_SECONDS + 1)],
    ["a session signed with another key", () => issueSession(OTHER_KEY, OWNER_ID, T0), "bad_signature", undefined],
    ["a session with a changed payload", () => {
      const [p, s] = issueSession(KEY, OWNER_ID, T0).split(".") as [string, string];
      return `${b64url(JSON.stringify({ ...JSON.parse(fromB64url(p)), exp: 9999999999 }))}.${s}`;
    }, "bad_signature", undefined],
    ["a validly signed session for someone other than the owner", () => issueSession(KEY, OWNER_ID + 1, T0), "not_owner", undefined],
    ["an empty session", () => "", "no_session", undefined],
  ];

  for (const [name, make, reason, when] of cases) {
    test(`${fn} refuses ${name} with reason ${reason}, in one line with no session value`, () => {
      const { lines, log } = capture();
      const token = make();
      const result = guard(fn, event(token), opts(log, when ? when() : later(60)));
      assert.equal(result.ok, false);
      if (result.ok) return;
      assert.equal(result.response.statusCode, 401);
      assert.ok(!JSON.stringify(result.response).includes(token || "\u0000"), "the response does not echo the session");
      oneRefusal(lines, fn, reason);
      noSecretsIn(lines[0]!, ...(token ? [token] : []));
    });
  }
}

test("front reads its session only from its own cookie, not from a header or the query string", () => {
  const token = issueSession(KEY, OWNER_ID, T0);
  const { lines, log } = capture();
  const viaHeader = {
    rawPath: "/",
    headers: { authorization: `Bearer ${token}`, "x-session": token },
    queryStringParameters: { session: token },
    cookies: [`not_${COOKIE_NAME}=${token}`],
  };
  const result = guard("front", viaHeader, { signingKey: KEY, ownerId: OWNER_ID, now: later(60), log });
  assert.equal(result.ok, false);
  oneRefusal(lines, "front", "no_session");
});

test("pusher does not accept a session from a cookie: front passes it on explicitly", () => {
  const token = issueSession(KEY, OWNER_ID, T0);
  const { lines, log } = capture();
  const result = guard("pusher", { draftId: "d1", cookies: [`${COOKIE_NAME}=${token}`] }, { signingKey: KEY, ownerId: OWNER_ID, now: later(60), log });
  assert.equal(result.ok, false);
  oneRefusal(lines, "pusher", "no_session");
});
