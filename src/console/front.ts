// front: the console's one public address (PRD-001, ADR-0021). It serves the page, the GitHub sign-in and the
// chat. Everything but sign-in needs the owner's session (J-701); the chat streams (J-702); the Run button is a
// link to GitHub's Run page (J-704); the page and GET /status show the factory's status from its records (J-705);
// the page and GET /results present each outcome's result once all its jobs are proven (J-706).
// Every outside service is passed in, so this file makes no call of its own.
// With projects, the page has a view for the outcome owner and one for the factory manager, for any project (J-178).
// Tests: tests/J-178, tests/J-702/front.test.ts, tests/J-705/front-status.test.ts, tests/J-706/front-result.test.ts.
import { randomBytes } from "node:crypto";
import { COOKIE_NAME, STATE_COOKIE_NAME, STATE_TTL_SECONDS, completeSignIn, guard, startSignIn, type GitHubApi } from "./session.ts";
import { newFileDiff, sha256Hex } from "./diff.ts";
import { APPROVE_SAYS, nextVersion } from "./version.ts";
import { chat, firstCallBytes, type DraftStore, type KnownConstraints, type Model, type Turn } from "./chat.ts";
import type { Constraint } from "../planning/constraint-text.ts";
import { startMessage, type ChatBudget, type Held } from "./chat-budget.ts";
import { runButton } from "./run-link.ts";
import { SPEND_CAP_REACHED, capReached, dayOf, meteredModel, type Meter } from "./spend.ts";
import { renderStatus, statusFromRecords, statusUnavailable, type FactoryStatus, type StatusSource } from "./status.ts";
import { outcomeResults, renderResults, resultsUnavailable, type ResultSource, type Results } from "./result.ts";
import { NEW_PROJECT_SCRIPT, newProjectPage, projectsNav, renderSetup, renderSpending, spendingOf, type Setup, type View } from "./views.ts";
import { titleOf, type Recent, type RecentStore } from "./recent.ts";
import { projectChange, PROJECT_REFUSALS, type ProjectRequest } from "./project.ts";
import { ANSWER_REFUSALS, answerChange, questionOf, togetherChange, type Answer, type Question } from "./answer.ts";
import { settle, type FindingAnswer } from "../reviewer/waiting.ts";
import type { Mailbox } from "./mailbox.ts";
import { MAILBOX_SCRIPT, renderMailbox, renderYours } from "./mailbox-page.ts";
import { by, canWait, forOutcomeOwner, managerNow, ownerNow, shortName } from "./now.ts";
import { STYLE, STYLE_PATH } from "./style.ts";
import type { Step } from "../run/project-steps.ts";
import type { BudgetApproval } from "../run/month-budget.ts";
import type { CheckType } from "../store/graph-store.ts";

/** The largest chat request body front accepts. */
export const MAX_MESSAGE_BYTES = 16 * 1024;

type Log = (line: string) => void;
export interface Writer { write(chunk: string): void | Promise<void>; end(): void | Promise<void> }
export interface Head { statusCode: number; headers: Record<string, string>; cookies?: string[] }
export type Open = (head: Head) => Writer;

export interface FrontDeps {
  config: { ownerId: number; clientId: string; repository: string; modelId: string };
  secrets(): Promise<{ signingKey: string; clientSecret: string }>;
  drafts: DraftStore;
  /** Each project's recent conversations (J-268). The deployed front always has them. */
  recent?: RecentStore;
  states: { consume(state: string): Promise<boolean> };
  model: Model;
  github(clientSecret: string): GitHubApi;
  now(): Date;
  newId(): string;
  log: Log;
  /** The day's spend cap (J-707). The deployed front always has one. */
  meter?: Meter;
  /** The project's month, which the chat spends from (J-181). The deployed front always has one. */
  budget?: ChatBudget;
  /** What every product must keep, for the chat (J-191). The deployed front always has it. */
  constraints?(): Promise<Constraint[]>;
  /** Passes an approval to pusher (J-703). Without it, approval is not set up. */
  approve?(request: { session: string; draftId: string; sha256: string; path?: string }): Promise<{ ok: boolean; pr?: string; reason?: string }>;
  /** An outcome on the factory's main, undefined when there is none (J-192). The deployed front always has it. */
  outcomes?(path: string): Promise<string | undefined>;
  /** The product repository whose records the page shows (J-705). Without it, the status is not set up. */
  status?: { source: StatusSource; repository: string; requiredChecks: readonly CheckType[] };
  /** Where an outcome's result is read from (J-706). Used only with status: proof is the status's. */
  results?: { source: ResultSource };
  /** Every project of the factory (J-178). Used only with status, whose repository is the one shown first. */
  projects?: { list(): Promise<string[]>; open(repository: string): { status: StatusSource; results: ResultSource }; budgets(): Promise<BudgetApproval[]>; /** The setup steps of one (J-180). */ steps?(repository: string): Promise<Step[]> };
  /** Passes a new project the owner approved to pusher (J-180). */
  startProject?(request: { session: string; project: { repository: string; usd: number; every: string }; sha256: string }): Promise<{ ok: boolean; pr?: string; reason?: string }>;
  /** What waits for the owner in every project (J-179). Used only with projects. */
  mailbox?(now: Date): Promise<Mailbox>;
  /** Passes the owner's answer to pusher (J-179). */
  answer?(request: { session: string; answer: { question: Question; answer: Answer }; sha256: string } | { session: string; together: { project: string; answers: unknown }; sha256: string }): Promise<{ ok: boolean; pr?: string; reason?: string }>;
}

/** The project a request is about, and the ones there are to choose from (J-178). */
interface Chosen { repository: string; status: StatusSource; results: ResultSource | undefined; all: string[]; listed: boolean }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SHA256 = /^[0-9a-f]{64}$/;
const JSON_TYPE = { "content-type": "application/json; charset=utf-8" };
const NO_STORE = { "cache-control": "no-store" };

async function send(open: Open, statusCode: number, body: string, headers: Record<string, string> = {}, cookies?: string[]) {
  const head: Head = { statusCode, headers: { "content-type": "text/plain; charset=utf-8", ...NO_STORE, ...headers } };
  if (cookies !== undefined) head.cookies = cookies;
  const w = open(head);
  if (body !== "") await w.write(body);
  await w.end();
}

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** The page a sign-in comes back to (J-266): a project, a conversation or both, and nothing else, so no link can send the owner elsewhere. */
const RETURN_COOKIE = "factory_return";
function pageOf(q: { project?: unknown; draft?: unknown }): string {
  const to = new URLSearchParams();
  if (typeof q.project === "string" && /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/.test(q.project)) to.set("project", q.project);
  if (typeof q.draft === "string" && UUID.test(q.draft)) to.set("draft", q.draft);
  return String(to);
}
const returnCookie = (value: string, seconds: number) => `${RETURN_COOKIE}=${value}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${seconds}`;

function signInPage(back = ""): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Factory console</title>` +
    `<meta name="viewport" content="width=device-width, initial-scale=1"><style>${STYLE}</style></head><body class="door"><h1>Factory console</h1><p><a href="/signin${back === "" ? "" : escape(`?${back}`)}">Sign in with GitHub</a></p></body></html>`;
}

function signedInPage(back = ""): string {
  const to = back === "" ? "/" : escape(`/?${back}`);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="refresh" content="0; url=${to}">` +
    `<title>Signed in</title></head><body><p>Signed in. <a href="${to}">Open the console</a>.</p></body></html>`;
}

// J-266: every request a page makes can find the sign-in ended. Signing in happens in another tab, so what is on this page stays.
const SIGNED_OUT = `
const signedOut = (said) => {
  const a = document.createElement("a"); a.href = "/signin"; a.textContent = "Sign in again"; a.target = "_blank"; a.rel = "noopener noreferrer";
  said.textContent = ""; said.append("Your sign-in has ended: one lasts an hour. ", a, " in a new tab, then come back to this one and try again.");
};`;

const htmlPage = (nonce: string, nav: string, main: string, script: string) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Factory console</title>` +
  `<meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="${STYLE_PATH}"></head><body>` +
  `<header class="top"><h1>Factory console</h1>${nav}</header><main>${main}</main><script nonce="${escape(nonce)}">${SIGNED_OUT}${script}</script></body></html>`;

// Choosing a project opens its page. The page's policy allows no form to be sent, so the script does it (J-178).
const PROJECT_SCRIPT = `
document.getElementById("project").addEventListener("change", (e) => {
  const to = new URL(location.href); to.searchParams.set("project", e.target.value); to.searchParams.delete("draft"); location.href = to.href;
});`;

// J-268: choosing a conversation opens it. Its time is shown as the owner's own clock has it, which only the browser knows.
const RECENT_SCRIPT = `
const recent = document.getElementById("conversation");
for (const o of document.querySelectorAll("#conversation option[data-at]")) o.textContent += " \\u00b7 " + new Date(o.dataset.at).toLocaleString([], { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
recent.addEventListener("change", (e) => {
  const to = new URL(location.href); to.searchParams.delete("view"); to.searchParams.delete("draft");
  if (e.target.value) to.searchParams.set("draft", e.target.value);
  location.href = to.href;
});
function nowOpen(id, said) {
  if (![...recent.options].some((o) => o.value === id)) { const o = document.createElement("option"); o.value = id; o.textContent = said.slice(0, 60); recent.append(o); }
  recent.value = id;
}`;
const recentMenu = (list: readonly Recent[], open: string | undefined): string =>
  `<p class="pick"><label for="conversation">Conversation</label> <select id="conversation"><option value=""${open === undefined ? " selected" : ""}>New conversation</option>` +
  list.map((r) => `<option value="${escape(r.id)}" data-at="${escape(r.at)}"${r.id === open ? " selected" : ""}>${escape(r.title)}</option>`).join("") + `</select></p>`;

/** A conversation the page was asked for by its link (J-266), or that there is no such one. */
type Opened = { id: string; conversation: readonly Turn[] } | "none";
const renderOpened = (o: Opened | undefined): string => o === undefined ? "" : o === "none" ? `<p>There is no such conversation in this project.</p>`
  : o.conversation.map((t) => `<p class="${t.role === "user" ? "you" : "agent"}">${escape(t.text)}</p>`).join("");

// The outcome owner's page: the Run button and the chat. Its one script streams the reply from POST /chat into the page.
function consolePage(repository: string, nonce: string, status: string, results: string, now: string, chosen?: { nav: string; repository: string; script: string }, asks = false, open?: Opened): string {
  const script = `
const form = document.getElementById("chat"), project = form.dataset.repository, log = document.getElementById("log"), box = document.getElementById("text");
let draftId = form.dataset.draft || null;
form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const text = box.value.trim(); if (!text) return;
  box.value = ""; form.querySelector("button").disabled = true;
  const you = document.createElement("p"); you.className = "you"; you.textContent = text; log.append(you);
  const them = document.createElement("p"); them.className = "agent"; log.append(them);
  try {
    const res = await fetch("/chat", { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ text, ...(draftId ? { draftId } : {}), ...(project ? { project } : {}) }) });
    if (res.status === 401) { signedOut(them); box.value = text; form.querySelector("button").disabled = false; return; }
    if (res.headers.get("x-draft-id")) draftId = res.headers.get("x-draft-id");
    // The address opens this conversation again, after a reload or from the browser's history.
    if (draftId) { const at = new URL(location.href); at.searchParams.set("draft", draftId); history.replaceState(null, "", at.href); if (typeof nowOpen === "function") nowOpen(draftId, text); }
    const reader = res.body.getReader(), dec = new TextDecoder();
    for (;;) { const { done, value } = await reader.read(); if (done) break; them.textContent += dec.decode(value, { stream: true }); }
    if (!res.ok && !them.textContent) them.textContent = "Refused (" + res.status + ").";
  } catch { them.textContent += " [connection lost]"; }
  form.querySelector("button").disabled = false;
  if (draftId) showDraft();
});
// The draft, exactly as it would be committed, and the hash of what is shown: approving sends that hash back.
const panel = document.getElementById("draft"), diff = document.getElementById("diff"), approve = document.getElementById("approve"), result = document.getElementById("result");
const SAYS = ${JSON.stringify(APPROVE_SAYS)};
let shown = null;
async function showDraft() {
  const res = await fetch("/draft?id=" + encodeURIComponent(draftId));
  if (!res.ok) { panel.hidden = true; return; }
  shown = await res.json();
  diff.textContent = shown.diff; result.textContent = ""; approve.disabled = false; approve.textContent = "Approve"; panel.hidden = false;
  if (shown.approved) isApproved(shown.approved.url, shown.approved.pr ? "See its pull request" : "See it in the factory");
}
// J-269: approved, and the same text is not approved twice.
function isApproved(url, says) {
  approve.textContent = "Approved"; approve.disabled = true; result.textContent = "";
  const a = document.createElement("a"); a.href = url; a.textContent = says; a.target = "_blank"; a.rel = "noopener noreferrer"; result.append(a);
}
approve.addEventListener("click", async () => {
  if (!shown) return;
  approve.disabled = true; result.textContent = "Opening the pull request...";
  const res = await fetch("/approve", { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ draftId: shown.id, sha256: shown.sha256, path: shown.path }) });
  const r = await res.json().catch(() => ({}));
  if (res.status === 401 || r.reason === "no_valid_session") { signedOut(result); approve.disabled = false; }
  else if (r.ok && r.pr) isApproved(r.pr, "Pull request opened");
  else { result.textContent = "Not opened. " + (SAYS[r.reason] || "Something went wrong that this page has no words for (" + (r.reason || res.status) + ")."); approve.disabled = false; }
});
if (draftId) showDraft();`;
  return htmlPage(nonce, chosen?.nav ?? "", now + results +
    `<div class="part"><h2>Ask for something</h2><p class="why">Say the outcome you want, in your own words. An AI product owner asks what it needs to know and writes it up. Nothing is built until you approve that text.</p></div>` +
    `<section id="log" aria-live="polite">${renderOpened(open)}</section>` +
    `<form id="chat"${chosen === undefined ? "" : ` data-repository="${escape(chosen.repository)}"`}${typeof open === "object" ? ` data-draft="${escape(open.id)}"` : ""}><label for="text">What should ${escape(chosen === undefined ? "it" : shortName(chosen.repository))} do next?</label><textarea id="text" rows="4" cols="60" aria-label="Message to the product owner"></textarea>` +
    `<button type="submit">Send</button>${typeof open === "object" ? ` <a href="/${chosen === undefined ? "" : escape(`?${pageOf({ project: chosen.repository })}`)}">Start a new conversation</a>` : ""}</form>` +
    `<section id="draft" hidden><h2>Read it, then approve it</h2><p>${by("ai")} It counts only once you approve it. This is exactly what the factory will build. To change it, say so above.</p><pre id="diff"></pre><button id="approve" type="button">Approve</button> <span id="result"></span></section>` +
    status + `<div class="part"><details class="more"><summary>Start a run by hand, and the rules every project keeps</summary><p>The factory starts its own runs. To start one now:</p><p>${runButton(repository)}</p>` +
    `<p>Every project must also keep the <a href="https://github.com/${escape(repository)}/tree/main/enterprise" target="_blank" rel="noopener noreferrer">enterprise requirements</a>.</p></details></div>`, script + (chosen === undefined ? "" : chosen.script) + (asks ? MAILBOX_SCRIPT : ""));
}

const pageHeaders = (nonce: string) => ({
  "content-type": "text/html; charset=utf-8",
  "content-security-policy":
    `default-src 'none'; script-src 'nonce-${nonce}'; connect-src 'self'; style-src 'self'; ` +
    `form-action 'none'; base-uri 'none'; frame-ancestors 'none'`,
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
});

function body(event: any): string {
  const raw = typeof event?.body === "string" ? event.body : "";
  return event?.isBase64Encoded ? Buffer.from(raw, "base64").toString("utf8") : raw;
}

function cookie(event: any, name: string): string | undefined {
  for (const c of Array.isArray(event?.cookies) ? event.cookies : []) {
    const i = String(c).indexOf("=");
    if (i > 0 && String(c).slice(0, i).trim() === name) return String(c).slice(i + 1).trim();
  }
  return undefined;
}

function header(event: any, name: string): string {
  for (const [k, v] of Object.entries(event?.headers ?? {})) if (k.toLowerCase() === name) return String(v);
  return "";
}

const queryOf = (event: any): Record<string, unknown> => event?.queryStringParameters ?? Object.fromEntries(new URLSearchParams(String(event?.rawQueryString ?? "")));

/** front's handler: one call of open, then the body, then end. */
export function frontApp(d: FrontDeps) {
  return async function handle(event: any, open: Open): Promise<void> {
    const method = String(event?.requestContext?.http?.method ?? "").toUpperCase();
    const path = String(event?.rawPath ?? "");
    const { signingKey, clientSecret } = await d.secrets();
    const now = d.now();

    if (path === "/signin" && method === "GET") {
      const back = pageOf(queryOf(event));
      const { state, cookie: stateCookie } = startSignIn(signingKey, now);
      const to = new URL("https://github.com/login/oauth/authorize");
      to.search = new URLSearchParams({ client_id: d.config.clientId, state }).toString();
      return send(open, 302, "", { location: to.toString() }, back === "" ? [stateCookie] : [stateCookie, returnCookie(back, STATE_TTL_SECONDS)]);
    }

    if (path === "/callback" && method === "GET") {
      const q = event?.queryStringParameters ?? Object.fromEntries(new URLSearchParams(String(event?.rawQueryString ?? "")));
      const o: Parameters<typeof completeSignIn>[0] = {
        code: typeof q.code === "string" ? q.code : "",
        states: d.states, ownerId: d.config.ownerId, signingKey, now, github: d.github(clientSecret), log: d.log,
      };
      if (typeof q.state === "string") o.state = q.state;
      const sc = cookie(event, STATE_COOKIE_NAME);
      if (sc !== undefined) o.stateCookie = sc;
      const r = await completeSignIn(o);
      const clear = `${STATE_COOKIE_NAME}=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0`;
      if (!r.ok) return send(open, 401, "Sign-in refused.", {}, [clear]);
      // Not a redirect: GitHub's return is a cross-site navigation, and browsers keep the SameSite=Strict session
      // cookie off any redirect in it. This page moves on to the console itself, a same-site navigation.
      const kept = cookie(event, RETURN_COOKIE);
      const back = kept === undefined ? "" : pageOf(Object.fromEntries(new URLSearchParams(kept)));
      return send(open, 200, signedInPage(back), { "content-type": "text/html; charset=utf-8", "referrer-policy": "no-referrer" }, kept === undefined ? [r.cookie, clear] : [r.cookie, clear, returnCookie("", 0)]);
    }

    const g = guard("front", event, { signingKey, ownerId: d.config.ownerId, now, log: d.log });
    if (!g.ok) return send(open, 401, signInPage(path === "/" ? pageOf(queryOf(event)) : ""), { "content-type": "text/html; charset=utf-8" });

    if (path === "/console.css") {
      if (method !== "GET") return send(open, 405, "Method not allowed.", { allow: "GET" });
      return send(open, 200, STYLE, { "content-type": "text/css; charset=utf-8", "cache-control": "private, max-age=31536000, immutable", "x-content-type-options": "nosniff" });
    }

    // The factory's status, computed from the product's records (J-705). The error's text is not logged: it may
    // name a URL or carry text from the records.
    const readStatus = async (project?: Chosen) => {
      if (d.status === undefined) return undefined;
      try {
        return await statusFromRecords(project?.status ?? d.status.source, { repository: project?.repository ?? d.status.repository, requiredChecks: d.status.requiredChecks, now });
      } catch (e) {
        d.log(JSON.stringify({ fn: "front", outcome: "error", reason: "status_failed", error: e instanceof Error ? e.name : "unknown" }));
        return null;
      }
    };

    // Each outcome's result, from the same status (J-706). As above, the error's text is not logged.
    const readResults = async (s: FactoryStatus, project?: Chosen): Promise<Results | null> => {
      try {
        return await outcomeResults(project?.results ?? d.results!.source, s);
      } catch (e) {
        d.log(JSON.stringify({ fn: "front", outcome: "error", reason: "results_failed", error: e instanceof Error ? e.name : "unknown" }));
        return null;
      }
    };

    // J-178: undefined without projects; null for a project that is not listed. As above, the error's text is not logged.
    const query: any = queryOf(event);
    const failed = (reason: string, e: unknown) => d.log(JSON.stringify({ fn: "front", outcome: "error", reason, error: e instanceof Error ? e.name : "unknown" }));
    const choose = async (name: unknown): Promise<Chosen | null | undefined> => {
      if (d.projects === undefined || d.status === undefined) return undefined;
      const own = d.status.repository;
      const listed = await d.projects.list().catch((e) => { failed("projects_failed", e); return undefined; });
      const all = listed === undefined || listed.length === 0 ? [own] : listed;
      const find = (r: string) => all.find((p) => p.toLowerCase() === r.toLowerCase());
      const repository = name === undefined ? find(own) ?? all[0]! : typeof name === "string" ? find(name) : undefined;
      if (repository === undefined) return null;
      const source = listed === undefined ? { status: d.status.source, results: d.results?.source } : d.projects.open(repository);
      return { repository, ...source, all, listed: listed !== undefined };
    };

    // J-180: the projects still being set up: those with no graph.md, which their first run brings, and a step not known done.
    const setupLeft = async (chosen: Chosen): Promise<Setup[]> => {
      const p = d.projects!;
      if (p.steps === undefined || !chosen.listed) return [];
      const all = await Promise.all(chosen.all.map(async (repository): Promise<Setup | undefined> => {
        try {
          if ((await p.open(repository).status.productFile?.("graph.md")) !== undefined) return undefined;
          const steps = await p.steps!(repository);
          return steps.every((s) => s.done === true) ? undefined : { repository, steps };
        } catch (e) {
          failed("setup_failed", e);
          return { repository, unavailable: true };
        }
      }));
      return all.filter((s): s is Setup => s !== undefined);
    };

    // J-180 (ADR-0049 points 3, 4 and 6): without a hash, the exact change a new project makes; with it, pusher opens it.
    if (path === "/project") {
      if (method !== "POST") return send(open, 405, "Method not allowed.", { allow: "POST" });
      if (!/^application\/json\s*(;|$)/i.test(header(event, "content-type"))) return send(open, 415, "Send JSON.");
      const refuse = (status: number, reason: string) => send(open, status, JSON.stringify({ ok: false, reason }), JSON_TYPE);
      if (d.projects === undefined || d.startProject === undefined) return refuse(503, "projects_not_set_up");
      let req: unknown;
      try { req = JSON.parse(body(event)); } catch { return refuse(400, PROJECT_REFUSALS.badRequest); }
      const asked = (typeof req === "object" && req !== null ? req : {}) as Record<string, unknown>;
      const change = projectChange(asked as unknown as ProjectRequest, { factoryRepository: d.config.repository, now });
      if (!change.ok) return refuse(400, change.reason);
      const product = change.entry.product;
      const listed = await d.projects.list().catch((e) => { failed("projects_failed", e); return undefined; });
      if (listed === undefined) return refuse(502, "projects_unavailable");
      if (listed.some((p) => p.toLowerCase() === product.toLowerCase())) return refuse(409, PROJECT_REFUSALS.alreadyExists);
      if (asked["sha256"] === undefined) return send(open, 200, JSON.stringify({ ok: true, change: change.text, sha256: change.sha256 }), JSON_TYPE);
      if (asked["sha256"] !== change.sha256) return refuse(409, PROJECT_REFUSALS.changedAfterApproval);
      const r = await d.startProject({ session: cookie(event, COOKIE_NAME)!, project: { repository: product, usd: asked["usd"] as number, every: asked["every"] as string }, sha256: change.sha256 });
      return r.ok ? send(open, 200, JSON.stringify({ ok: true, pr: r.pr }), JSON_TYPE) : refuse(409, String(r.reason));
    }

    // J-179 (ADR-0049 points 3 to 5): without a hash, the exact change an answer makes; with it, pusher opens it. The list is
    // computed again each time, and an entry's ID holds what it rests on: one that has changed is not found.
    if (path === "/answer") {
      if (method !== "POST") return send(open, 405, "Method not allowed.", { allow: "POST" });
      if (!/^application\/json\s*(;|$)/i.test(header(event, "content-type"))) return send(open, 415, "Send JSON.");
      const refuse = (status: number, reason: string) => send(open, status, JSON.stringify({ ok: false, reason }), JSON_TYPE);
      if (d.mailbox === undefined || d.answer === undefined) return refuse(503, "mailbox_not_set_up");
      let req: unknown;
      try { req = JSON.parse(body(event)); } catch { return refuse(400, ANSWER_REFUSALS.badRequest); }
      const asked = (typeof req === "object" && req !== null ? req : {}) as Record<string, unknown>;
      const given = (typeof asked["answer"] === "object" && asked["answer"] !== null ? asked["answer"] : {}) as Record<string, unknown>;
      const mailbox = await d.mailbox(now).catch((e) => { failed("mailbox_failed", e); return undefined; });
      if (mailbox === undefined) return refuse(502, "mailbox_unavailable");
      const entry = [...mailbox.entries, ...(mailbox.controls ?? [])].find((e) => e.id === asked["entry"]);
      if (entry === undefined) return refuse(409, ANSWER_REFUSALS.entryChanged);
      const question = questionOf(entry);
      const answer: Answer = { answer: given["answer"], usd: given["usd"], reason: given["reason"], expires: given["expires"] };
      const change = answerChange(question, answer, now);
      if (!change.ok) return refuse(400, change.reason);
      if (asked["sha256"] === undefined) return send(open, 200, JSON.stringify({ ok: true, path: change.path, change: change.text, sha256: change.sha256 }), JSON_TYPE);
      if (asked["sha256"] !== change.sha256) return refuse(409, ANSWER_REFUSALS.changedAfterApproval);
      const r = await d.answer({ session: cookie(event, COOKIE_NAME)!, answer: { question, answer }, sha256: change.sha256 });
      return r.ok ? send(open, 200, JSON.stringify({ ok: true, pr: r.pr }), JSON_TYPE) : refuse(409, String(r.reason));
    }

    // J-196: the same for the answers to one project's findings, confirmed together. An answer to a finding that has changed is left
    // out and named; the others stand, and the hash the owner confirms covers exactly those.
    if (path === "/answers") {
      if (method !== "POST") return send(open, 405, "Method not allowed.", { allow: "POST" });
      if (!/^application\/json\s*(;|$)/i.test(header(event, "content-type"))) return send(open, 415, "Send JSON.");
      const refuse = (status: number, reason: string, more: object = {}) => send(open, status, JSON.stringify({ ok: false, reason, ...more }), JSON_TYPE);
      if (d.mailbox === undefined || d.answer === undefined) return refuse(503, "mailbox_not_set_up");
      let req: unknown;
      try { req = JSON.parse(body(event)); } catch { return refuse(400, ANSWER_REFUSALS.badRequest); }
      const asked = (typeof req === "object" && req !== null ? req : {}) as Record<string, unknown>;
      const whole = togetherChange(asked["project"], asked["answers"], now);
      if (!whole.ok) return refuse(400, whole.reason);
      const given = whole.entry as unknown as { product: string; answers: FindingAnswer[] };
      const mailbox = await d.mailbox(now).catch((e) => { failed("mailbox_failed", e); return undefined; });
      if (mailbox === undefined || mailbox.unread.includes(given.product)) return refuse(502, "mailbox_unavailable");
      const { take, left } = settle(mailbox.together?.find((t) => t.project === given.product)?.findings ?? [], given.answers);
      if (take.length === 0) return refuse(409, ANSWER_REFUSALS.entryChanged, { left });
      const answers = take.map((t) => t.answer);
      const change = togetherChange(given.product, answers, now);
      if (!change.ok) return refuse(400, change.reason);
      if (asked["sha256"] === undefined) return send(open, 200, JSON.stringify({ ok: true, path: change.path, change: change.text, sha256: change.sha256, left }), JSON_TYPE);
      if (asked["sha256"] !== change.sha256) return refuse(409, ANSWER_REFUSALS.changedAfterApproval, { left });
      const r = await d.answer({ session: cookie(event, COOKIE_NAME)!, together: { project: given.product, answers }, sha256: change.sha256 });
      return r.ok ? send(open, 200, JSON.stringify({ ok: true, pr: r.pr }), JSON_TYPE) : refuse(409, String(r.reason));
    }

    if (path === "/results") {
      if (method !== "GET") return send(open, 405, "Method not allowed.", { allow: "GET" });
      if (d.status === undefined || d.results === undefined) return send(open, 503, JSON.stringify({ ok: false, reason: "results_not_set_up" }), JSON_TYPE);
      const project = await choose(query.project);
      if (project === null) return send(open, 404, "No such project.");
      const s = await readStatus(project);
      const r = s ? await readResults(s, project) : null;
      if (!r) return send(open, 502, JSON.stringify({ ok: false, reason: "results_unavailable" }), JSON_TYPE);
      return send(open, 200, JSON.stringify(r), JSON_TYPE);
    }

    if (path === "/status") {
      if (method !== "GET") return send(open, 405, "Method not allowed.", { allow: "GET" });
      if (d.status === undefined) return send(open, 503, JSON.stringify({ ok: false, reason: "status_not_set_up" }), JSON_TYPE);
      const project = await choose(query.project);
      if (project === null) return send(open, 404, "No such project.");
      const s = await readStatus(project);
      if (!s) return send(open, 502, JSON.stringify({ ok: false, reason: "status_unavailable" }), JSON_TYPE);
      return send(open, 200, JSON.stringify(s), JSON_TYPE);
    }

    if (path === "/") {
      if (method !== "GET") return send(open, 405, "Method not allowed.", { allow: "GET" });
      const nonce = randomBytes(18).toString("base64");
      const project = await choose(query.project);
      if (project === null) return send(open, 404, "No such project.");
      const view: View = project !== undefined && query.view === "manager" ? "manager" : project !== undefined && query.view === "new" ? "new" : "owner";
      const reading = project === undefined || d.mailbox === undefined ? undefined : d.mailbox(now).catch((e) => { failed("mailbox_failed", e); return undefined; });
      // J-266: only this project's conversation is shown, and one that cannot be read stops nothing else on the page.
      const asked = view === "owner" && typeof query.draft === "string" && UUID.test(query.draft) ? await d.drafts.get(query.draft).catch((e) => { failed("draft_failed", e); return undefined; }) : undefined;
      const mine = asked !== undefined && (project === undefined || asked.project?.toLowerCase() === project.repository.toLowerCase());
      // J-268: the list stops nothing either. One opened by its link that is not in it is put there.
      let recent = project === undefined ? undefined : await d.recent?.list(project.repository).catch((e) => { failed("recent_failed", e); return undefined; });
      if (recent !== undefined && mine && !recent.some((r) => r.id === asked.id)) {
        const entry = { id: asked.id, title: titleOf(asked), at: asked.updatedAt };
        recent = [...recent, entry].sort((a, b) => b.at.localeCompare(a.at));
        await d.recent!.note(project!.repository, entry).catch((e) => failed("recent_failed", e));
      }
      const script = PROJECT_SCRIPT + (recent === undefined ? "" : RECENT_SCRIPT);
      const nav = project === undefined ? undefined : { script, nav: projectsNav(view, { ...project, waiting: (await reading)?.entries.filter((e) => !canWait(e) && !forOutcomeOwner(e)).length, asks: (await reading)?.entries.filter(forOutcomeOwner).length }) + (recent === undefined ? "" : recentMenu(recent, mine ? asked.id : undefined)), repository: project.repository };
      if (view === "new") {
        return send(open, 200, htmlPage(nonce, nav!.nav, newProjectPage(d.config.repository.split("/")[0]!), script + NEW_PROJECT_SCRIPT), pageHeaders(nonce));
      }
      if (view === "manager") {
        const budgets = await d.projects!.budgets().catch((e) => { failed("budgets_failed", e); return undefined; });
        const rows = await Promise.all(project!.all.map((r) => spendingOf({
          repository: r, source: project!.listed ? d.projects!.open(r).status : project!.status, budgets, now, failed: (e) => failed("spending_failed", e), ...(d.budget === undefined ? {} : { chat: d.budget.ledger }),
        })));
        return send(open, 200, htmlPage(nonce, nav!.nav, (reading === undefined ? "" : managerNow(await reading)) + (reading === undefined ? renderSpending(rows, now) : renderMailbox(await reading, renderSpending(rows, now))) + renderSetup(await setupLeft(project!)), script + (reading === undefined ? "" : MAILBOX_SCRIPT)), pageHeaders(nonce));
      }
      const opened: Opened | undefined = query.draft === undefined ? undefined : mine ? { id: asked.id, conversation: asked.conversation } : "none";
      const s = await readStatus(project);
      const status = s === undefined ? "" : s === null ? statusUnavailable() : renderStatus(s);
      let results = "", read: Results | null = null;
      if (d.results !== undefined && s !== undefined) {
        const r = read = s === null ? null : await readResults(s, project);
        results = r === null ? resultsUnavailable() : renderResults(r);
      }
      return send(open, 200, consolePage(d.config.repository, nonce, status, results, s === undefined ? "" : ownerNow({ repository: project?.repository ?? d.status!.repository, status: s, results: read, mailbox: await reading }) + (project === undefined ? "" : renderYours(await reading, project.repository)), nav, reading !== undefined, opened), pageHeaders(nonce));
    }

    if (path === "/draft") {
      if (method !== "GET") return send(open, 405, "Method not allowed.", { allow: "GET" });
      const q = event?.queryStringParameters ?? Object.fromEntries(new URLSearchParams(String(event?.rawQueryString ?? "")));
      const id = typeof q.id === "string" ? q.id : "";
      if (!UUID.test(id)) return send(open, 400, "Bad request.");
      const draft = await d.drafts.get(id);
      if (draft === undefined || typeof draft.path !== "string" || typeof draft.content !== "string") return send(open, 404, "No draft yet.");
      // J-192: shown under the name it will have. If main cannot be read, pusher, which reads it again, decides.
      const next = d.outcomes === undefined ? undefined : await nextVersion(draft.path, draft.content, d.outcomes).catch((e) => { failed("outcomes_failed", e); return undefined; });
      const as = next !== undefined && "path" in next ? next.path : draft.path;
      // J-269: approved already, as long as its text is the same: by its pull request, or, from before that was kept, because main has it.
      const hash = sha256Hex(draft.content);
      const approved = draft.approved?.sha256 === hash ? { url: draft.approved.pr, pr: true }
        : next !== undefined && "at" in next ? { url: `https://github.com/${d.config.repository}/blob/main/${next.at}`, pr: false } : undefined;
      return send(open, 200, JSON.stringify({ id, path: as, content: draft.content, sha256: hash, ...(approved === undefined ? {} : { approved }), diff: newFileDiff(as, draft.content) }), JSON_TYPE);
    }

    if (path === "/approve") {
      if (method !== "POST") return send(open, 405, "Method not allowed.", { allow: "POST" });
      if (!/^application\/json\s*(;|$)/i.test(header(event, "content-type"))) return send(open, 415, "Send JSON.");
      let req: unknown;
      try { req = JSON.parse(body(event)); } catch { return send(open, 400, "Bad request."); }
      const { draftId, sha256, path: shown } = (typeof req === "object" && req !== null && !Array.isArray(req) ? req : {}) as Record<string, unknown>;
      if (typeof draftId !== "string" || !UUID.test(draftId) || typeof sha256 !== "string" || !SHA256.test(sha256)) return send(open, 400, "Bad request.");
      if (shown !== undefined && (typeof shown !== "string" || !/^outcomes\/[a-z0-9-]{1,110}\.md$/.test(shown))) return send(open, 400, "Bad request.");
      if (d.approve === undefined) return send(open, 503, JSON.stringify({ ok: false, reason: "approval_not_set_up" }), JSON_TYPE);
      // pusher checks the owner's own session again: front passes it on, as J-701 requires.
      const r = await d.approve({ session: cookie(event, COOKIE_NAME)!, draftId, sha256, ...(shown === undefined ? {} : { path: shown }) });
      if (r.ok && r.pr !== undefined) {
        await (async () => { const kept = await d.drafts.get(draftId); if (kept !== undefined) await d.drafts.put({ ...kept, approved: { sha256, pr: r.pr! } }); })().catch((e) => failed("approved_failed", e));
      }
      return send(open, r.ok ? 200 : 409, JSON.stringify(r.ok ? { ok: true, pr: r.pr } : { ok: false, reason: r.reason }), JSON_TYPE);
    }

    if (path === "/chat") {
      if (method !== "POST") return send(open, 405, "Method not allowed.", { allow: "POST" });
      // A JSON body cannot come from a cross-site form, and the session cookie is SameSite=Strict besides.
      if (!/^application\/json\s*(;|$)/i.test(header(event, "content-type"))) return send(open, 415, "Send JSON.");
      const raw = body(event);
      if (Buffer.byteLength(raw) > MAX_MESSAGE_BYTES) return send(open, 413, "Message too long.");
      let req: unknown;
      try { req = JSON.parse(raw); } catch { return send(open, 400, "Bad request."); }
      if (typeof req !== "object" || req === null || Array.isArray(req)) return send(open, 400, "Bad request.");
      const { text, draftId } = req as Record<string, unknown>;
      if (typeof text !== "string" || text.trim() === "") return send(open, 400, "Bad request.");
      if (draftId !== undefined && (typeof draftId !== "string" || !UUID.test(draftId))) return send(open, 400, "Bad request.");
      const saved = draftId === undefined ? undefined : await d.drafts.get(draftId);
      if (draftId !== undefined && saved === undefined) return send(open, 404, "No such draft.");
      const named = (req as Record<string, unknown>)["project"];
      if ((d.projects !== undefined || d.budget !== undefined) && typeof named !== "string") return send(open, 400, "Choose a project first.");
      const project = await choose(named);
      if (project === null) return send(open, 404, "No such project.");
      if (project !== undefined && saved !== undefined && saved.project?.toLowerCase() !== project.repository.toLowerCase()) {
        return send(open, 409, "This conversation is about another project. Start a new one for this project.");
      }

      // Over the day's cap, nothing is called: the owner is told when it resets (J-707).
      if (d.meter !== undefined && !(await d.meter.canSpend(dayOf(now)))) {
        d.log(JSON.stringify({ fn: "front", outcome: "refused", reason: "spend_cap" }));
        return send(open, 429, capReached().message);
      }

      // J-191: without them the chat goes on and says so: the paid run checks the outcome against them again.
      const constraints: KnownConstraints | undefined = await d.constraints?.().catch((e) => { failed("constraints_failed", e); return "unreadable" as const; });

      // J-181 (ADR-0051 point 5): the most this message may cost is set aside in its project's month first.
      let held: Held | undefined;
      if (d.budget !== undefined) {
        if (project === undefined || d.meter === undefined) return send(open, 503, "The chat's budget is not set up.");
        const start = await startMessage(d.budget, { project: project.repository, modelId: d.config.modelId, now, inputBytes: firstCallBytes({ conversation: saved?.conversation ?? [], text, project: project.repository, ...(constraints === undefined ? {} : { constraints }) }) });
        if (!start.ok) {
          d.log(JSON.stringify({ fn: "front", outcome: "refused", reason: start.reason, ...(start.error === undefined ? {} : { error: start.error instanceof Error ? start.error.name : "unknown" }) }));
          return send(open, start.reason === "budget_unreadable" ? 503 : 402, start.message);
        }
        held = start.held;
      }

      const id = draftId ?? d.newId();
      const model = d.meter === undefined ? d.model : meteredModel({ model: d.model, meter: d.meter, draftId: id, now: d.now, log: d.log, ...(held === undefined ? {} : { called: held.called }) });
      const w = open({ statusCode: 200, headers: { "content-type": "text/plain; charset=utf-8", ...NO_STORE, "x-draft-id": id } });
      try {
        const args: Parameters<typeof chat>[0] = {
          text, promised: true, drafts: d.drafts, model, modelId: d.config.modelId, write: (c) => w.write(c), now, newId: () => id, log: d.log,
        };
        if (draftId !== undefined) args.draftId = draftId;
        if (project !== undefined) args.project = project.repository;
        if (constraints !== undefined) args.constraints = constraints;
        await chat(args);
        // J-268: the reply is already sent, and is kept whatever becomes of the list.
        if (d.recent !== undefined && project !== undefined) {
          await (async () => { const kept = await d.drafts.get(id); if (kept !== undefined) await d.recent!.note(project.repository, { id, title: titleOf(kept), at: kept.updatedAt }); })().catch((e) => failed("recent_failed", e));
        }
      } catch (e) {
        if (e instanceof Error && e.name === SPEND_CAP_REACHED) {
          d.log(JSON.stringify({ fn: "front", outcome: "refused", reason: "spend_cap" }));
          await w.write(`\n[${e.message}]`);
          return await w.end();
        }
        // The status is already sent; say so in the reply, and log the error's name only.
        d.log(JSON.stringify({ fn: "front", outcome: "error", reason: "chat_failed", error: e instanceof Error ? e.name : "unknown" }));
        await w.write("\n[The reply stopped: the model call failed. Try again.]");
      } finally {
        // If this fails, the whole amount stays counted: the total is never understated.
        await held?.settle().catch((e) => failed("chat_spend_failed", e));
      }
      return w.end();
    }

    return send(open, 404, "Not found.");
  };
}
