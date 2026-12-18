// J-701: only the owner can sign in (PRD-007, ADR-0021 point 2, ADR-0015 point 4).
// Sign-in goes through the GitHub App. A session is issued only when the GitHub user's numeric ID equals the
// configured owner ID. Sessions are HMAC-SHA256 signed with the stack's signing key and last at most an hour.
// The OAuth state binds GitHub's redirect to the browser that started the sign-in (RFC 6749 section 10.12) and
// works once. Every refusal is one JSON log line with a reason code and nothing else: no token, cookie, code,
// state or session value. No packages; GitHub's API, the state store and the clock are passed in.
// Tests: tests/J-701/sign-in.test.ts.
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const REASONS = {
  noSession: "no_session",
  expiredSession: "expired_session",
  badSignature: "bad_signature",
  notOwner: "not_owner",
  signInFailed: "sign_in_failed",
  badState: "bad_state",
} as const;
export type Reason = (typeof REASONS)[keyof typeof REASONS];
export const SESSION_TTL_SECONDS = 3600;
export const COOKIE_NAME = "factory_session";
export const STATE_COOKIE_NAME = "factory_signin_state";
export const STATE_TTL_SECONDS = 600;

type Fn = "front" | "pusher";
type Log = (line: string) => void;

function checkKey(key: string) {
  if (typeof key !== "string" || key.length < 32) throw new Error("signing key must be at least 32 characters");
}
const sign = (key: string, payload: string) => createHmac("sha256", key).update(payload).digest("base64url");

export function issueSession(key: string, userId: number, now: Date): string {
  checkKey(key);
  const iat = Math.floor(now.getTime() / 1000);
  const payload = Buffer.from(JSON.stringify({ sub: userId, iat, exp: iat + SESSION_TTL_SECONDS })).toString("base64url");
  return `${payload}.${sign(key, payload)}`;
}

export function verifySession(key: string, token: string, now: Date): { ok: true; userId: number } | { ok: false; reason: Reason } {
  checkKey(key);
  const parts = token.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return { ok: false, reason: REASONS.badSignature };
  const [payload, signature] = parts as [string, string];
  const expected = Buffer.from(sign(key, payload));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return { ok: false, reason: REASONS.badSignature };
  let claims: { sub?: unknown; exp?: unknown };
  try {
    claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  } catch {
    return { ok: false, reason: REASONS.badSignature };
  }
  if (typeof claims.sub !== "number" || typeof claims.exp !== "number") return { ok: false, reason: REASONS.badSignature };
  if (Math.floor(now.getTime() / 1000) >= claims.exp) return { ok: false, reason: REASONS.expiredSession };
  return { ok: true, userId: claims.sub };
}

export function sessionCookie(token: string): string {
  return `${COOKIE_NAME}=${token}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${SESSION_TTL_SECONDS}`;
}

const refuse = (log: Log, fn: Fn, reason: Reason) => log(JSON.stringify({ fn, outcome: "refused", reason }));

export interface GitHubApi {
  exchangeCode(code: string): Promise<string>;
  getUser(accessToken: string): Promise<{ id: number; login: string }>;
  /** Revokes a user token. Sign-in needs the token only to learn who signed in, so front keeps none (J-704). */
  revokeToken?(accessToken: string): Promise<void>;
}

export function startSignIn(key: string, now: Date): { state: string; cookie: string } {
  checkKey(key);
  const exp = Math.floor(now.getTime() / 1000) + STATE_TTL_SECONDS;
  const payload = Buffer.from(JSON.stringify({ n: randomBytes(24).toString("base64url"), exp })).toString("base64url");
  const state = `${payload}.${sign(key, payload)}`;
  return { state, cookie: `${STATE_COOKIE_NAME}=${state}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${STATE_TTL_SECONDS}` };
}

function stateValid(key: string, state: unknown, cookie: unknown, now: Date): boolean {
  if (typeof state !== "string" || typeof cookie !== "string" || !state || state.length !== cookie.length) return false;
  if (!timingSafeEqual(Buffer.from(state), Buffer.from(cookie))) return false;
  const [payload, signature, extra] = state.split(".");
  if (!payload || !signature || extra !== undefined) return false;
  const expected = Buffer.from(sign(key, payload));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return false;
  try {
    const { exp } = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    return typeof exp === "number" && Math.floor(now.getTime() / 1000) < exp;
  } catch {
    return false;
  }
}

// The user token is needed only to learn who signed in; it is revoked at once, so front holds no GitHub user token.
// A failed revocation does not change the sign-in's result; it is logged with no token in the line.
async function revoke(github: GitHubApi, accessToken: string | undefined, log: Log): Promise<void> {
  if (accessToken === undefined || github.revokeToken === undefined) return;
  try {
    await github.revokeToken(accessToken);
  } catch {
    log(JSON.stringify({ fn: "front", outcome: "warning", reason: "revoke_failed" }));
  }
}

export async function completeSignIn(o: {
  code: string; state?: string; stateCookie?: string; states: { consume(state: string): Promise<boolean> };
  ownerId: number; signingKey: string; now: Date; github: GitHubApi; log: Log;
}): Promise<{ ok: true; token: string; cookie: string } | { ok: false; reason: Reason }> {
  checkKey(o.signingKey);
  if (!stateValid(o.signingKey, o.state, o.stateCookie, o.now) || !(await o.states.consume(o.state!))) {
    refuse(o.log, "front", REASONS.badState);
    return { ok: false, reason: REASONS.badState };
  }
  let user: { id: number; login: string };
  let accessToken: string | undefined;
  try {
    accessToken = await o.github.exchangeCode(o.code);
    user = await o.github.getUser(accessToken);
  } catch {
    await revoke(o.github, accessToken, o.log);
    refuse(o.log, "front", REASONS.signInFailed);
    return { ok: false, reason: REASONS.signInFailed };
  }
  await revoke(o.github, accessToken, o.log);
  if (typeof user.id !== "number" || user.id !== o.ownerId) {
    refuse(o.log, "front", REASONS.notOwner);
    return { ok: false, reason: REASONS.notOwner };
  }
  const token = issueSession(o.signingKey, user.id, o.now);
  return { ok: true, token, cookie: sessionCookie(token) };
}

function tokenFrom(fn: Fn, event: any): string | undefined {
  if (fn === "pusher") return typeof event?.session === "string" ? event.session : undefined;
  for (const c of Array.isArray(event?.cookies) ? event.cookies : []) {
    const i = String(c).indexOf("=");
    if (i > 0 && String(c).slice(0, i).trim() === COOKIE_NAME) return String(c).slice(i + 1).trim();
  }
  return undefined;
}

export function guard(fn: Fn, event: unknown, o: { signingKey: string; ownerId: number; now: Date; log: Log }):
  { ok: true; userId: number } | { ok: false; response: { statusCode: number; headers: Record<string, string>; body: string } } {
  const response = { statusCode: 401, headers: { "content-type": "text/plain" }, body: "Sign in required." };
  const token = tokenFrom(fn, event);
  if (!token) { refuse(o.log, fn, REASONS.noSession); return { ok: false, response }; }
  const v = verifySession(o.signingKey, token, o.now);
  if (!v.ok) { refuse(o.log, fn, v.reason); return { ok: false, response }; }
  if (v.userId !== o.ownerId) { refuse(o.log, fn, REASONS.notOwner); return { ok: false, response }; }
  return { ok: true, userId: v.userId };
}
