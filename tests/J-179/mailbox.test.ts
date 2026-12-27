// J-179 (ADR-0049, ADR-0016, ADR-0048): what waits for the owner is listed and answered in the console. The owner,
// 2026-12-26: "use it as my mailbox for when human questions arise (conflict of mandate resolutions primarily and budget
// approvals for the project."
//
//   src/console/mailbox.ts    readMailbox(source, now) -> { entries, unread }: an unmet mandate, a month's budget that is reached
//     or missing, and a job waiting for the owner, for every project. An entry's id holds what it rests on.
//     tellOwner({ mailbox, told, send, url, log }): one email for each new entry
//   src/console/answer.ts     answerChange(question, answer, now): the one entry it makes, in which file, its text and hash;
//     withAnswer; isOneAnswer, the gate's check
//   src/console/front.ts      FrontDeps gains mailbox? and answer?; POST /answer { entry, answer }: without sha256, the change;
//     with it, pusher. The toggle says how many entries wait.
//   src/console/pusher.ts     the event { session, answer: { question, answer }, sha256 }, on answer/<file>-<hash>
//   src/gate/outcome-merge.ts decideAnswerPr; src/gate/send-backs.ts applies the send-backs on main to the products' records
// No network. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import * as nodeCrypto from "node:crypto";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { factoryConsole } from "../../infra/stacks/factory-console.ts";
import { checkWorkflowText } from "../../src/consistency/workflows.ts";
import { ANSWER_REFUSALS as A, answerChange, withAnswer } from "../../src/console/answer.ts";
import { CHAT_TOOLS } from "../../src/console/chat.ts";
import { frontApp } from "../../src/console/front.ts";
import { githubAppClient } from "../../src/console/github-write.ts";
import { githubRules, readMailbox, tellOwner } from "../../src/console/mailbox.ts";
import { pusherApp } from "../../src/console/pusher.ts";
import { COOKIE_NAME, issueSession } from "../../src/console/session.ts";
import { decideAnswerPr, gateOutcomes, OUTCOME_GATE_REASONS as G } from "../../src/gate/outcome-merge.ts";
import { applySendBacks } from "../../src/gate/send-backs.ts";
import { SEND_BACK_RECORD } from "../../src/reviewer/rounds.ts";
import { appOptions, BRANCH, github as product, T0, writes } from "../J-106/records-fake.ts";
import { GRAPH, PRD_PATH, PRODUCT } from "../J-103/tictactoe.ts";
import { PRD_NOW, RECORDS_NOW } from "../J-103/tictactoe-now.ts";

const KEY = "k".repeat(16) + "0123456789abcdefghijklmnopqrstuv";
const OWNER_ID = 14298783;
const FACTORY = "tjgionet/minimum-viable-factory";
const GAME = "acme/game";
const NOW = new Date("2026-12-26T12:00:00Z");
const RUN = "https://github.com/acme/game/actions/runs/7";
const line = (o: unknown) => JSON.stringify(o) + "\n";
const OWNERS = new Map([["ER-001", "tjgionet"], ["ADR-0024", "owner"]]);
const MANDATE = { id: "ER-001", title: "No secrets committed", scope: "every-job", status: "in-force" as const, criteria: [{ id: "ER-001-C1", text: "No file holds a secret.", check: "no-secrets" }], concepts: [] };
const waiver = (o: Record<string, unknown> = {}) => ({ mandate: "ER-001", product: GAME, approvedBy: "tjgionet", reason: "Old keys, revoked", expires: "2027-01-31", ...o });
const budget = (monthlyUsd = 10) => ({ product: GAME, monthlyUsd, from: "2026-12", approvedBy: "owner", reason: "r", on: "2026-12-01" });

const GAME_MAIN: Record<string, string> = {
  "graph.md": "# Graph\n\n## Outcomes\n\n| ID | Outcome | Factory outcome |\n|---|---|---|\n| [PRD-001](prd/PRD-001-play.md) | Play | outcomes/play.md |\n\n## Jobs\n\n| Job | Title | Requires | Anchors | Status |\n|---|---|---|---|---|\n| J-1 | Deal the cards | | `src/` | open |\n",
  "prd/PRD-001-play.md": "# PRD-001: Play\n\nOutcome: outcomes/play.md in tjgionet/minimum-viable-factory, approved by the owner.\nPersonas: a player\n\n## Done when\n- Cards are dealt\n\n## Criteria\n- PRD-001-C1 Seven cards are dealt [serves 1]\n",
  "jobs/J-1.md": "### J-1 Deal the cards\nRequires: none. Anchors: `src/`.\nPursues: PRD-001-C1.\n",
};
const refusal = (n: number) => line({ op: "node", node: { id: `attempt-${n}`, graph: "exploration", kind: "refused-attempt", status: "open", payload: { jobId: "J-1", reason: "check_failed", detail: `test ${n} failed`, pr: `https://github.com/acme/game/pull/${n}`, at: `2026-12-2${n % 6}T10:00:00.000Z` } } });
const run = (costUsd: number, needsUsd?: number) => line({ op: "run", run: { ...(needsUsd === undefined ? {} : { cap: "budget", needsUsd }), runId: "1#tests", startedAt: "2026-12-26T10:00:00.000Z", endedAt: "2026-12-26T10:05:00.000Z", endedBy: "done", usage: { calls: 1, tokens: 1, costUsd }, caps: { calls: 50, tokens: 1000, costUsd: 3, deadline: "2026-12-26T11:00:00.000Z" } } });

/** One project's records: what its mandate's check said last, what it spent, how often J-1 was refused. */
function records(o: { met?: boolean; spent?: number; needs?: number; refused?: number } = {}): Record<string, string> {
  return {
    "nodes.jsonl": line({ op: "node", node: { id: "enterprise/ER-001-C1", graph: "exploration", kind: "test", status: "open" } }) + Array.from({ length: o.refused ?? 0 }, (_, i) => refusal(i + 1)).join(""),
    "edges.jsonl": "", "runs.jsonl": run(o.spent ?? 1, o.needs),
    "evidence.jsonl": line({ op: "evidence", evidence: { testNode: "enterprise/ER-001-C1", checkType: "static", runAt: "2026-12-25T10:00:00.000Z", passed: o.met !== false, commit: "abc1230", runLink: RUN, criteria: ["ER-001-C1"] } }),
  };
}
type World = Parameters<typeof records>[0] & { budgets?: any[]; waivers?: any[]; chat?: number; broken?: boolean };
function source(w: World) {
  const failures: unknown[] = [];
  return { failures, source: {
    list: async () => (w.broken ? ["acme/broken", GAME] : [GAME]), budgets: async () => w.budgets ?? [budget()],
    rules: async () => ({ mandates: [MANDATE], owners: OWNERS, waivers: w.waivers ?? [] }),
    open: (r: string) => ({ status: { stateFile: async (f: string) => { if (r !== GAME) throw new Error("down"); return records(w)[f]; }, actionsRuns: async () => [], productFile: async (f: string) => GAME_MAIN[f], hasTests: async () => false } }),
    ...(w.chat === undefined ? {} : { chat: { spent: async () => w.chat!, byRuns: async () => 0 } as any }), failed: (e: unknown) => void failures.push(e),
  } };
}
const read = (w: World = {}, now = NOW) => readMailbox(source(w).source, now);
const only = async (w: World) => { const m = await read(w); assert.equal(m.entries.length, 1, JSON.stringify(m)); return m.entries[0]!; };

test("a project with nothing to decide has no entry", async () => {
  assert.deepEqual(await read(), { entries: [], unread: [] });
  assert.deepEqual((await read({ met: false, waivers: [waiver()] })).entries, [], "a waived mandate waits for no one");
});

test("an unmet mandate, a reached budget and a job waiting for the owner are each listed with their evidence", async () => {
  const mandate = await only({ met: false });
  assert.deepEqual([mandate.kind, mandate.project, mandate.subject, mandate.answers], ["mandate", GAME, "ER-001", ["waive"]]);
  assert.match(mandate.evidence[0]!.text, /ER-001-C1: No file holds a secret\..*2026-12-25 at abc1230/);
  assert.equal(mandate.evidence[0]!.url, RUN);
  assert.equal((await only({ met: false, waivers: [waiver({ expires: "2026-12-26" })] })).subject, "ER-001", "a waiver that has expired waives nothing");

  assert.deepEqual((await read({ spent: 7.5 })).entries, [], "what is left can still be spent (J-194)");
  assert.deepEqual((await read({ spent: 7.5, needs: 2.5 })).entries, [], "what the last run needed fits now");
  const reached = await only({ spent: 7.5, needs: 2.51 });
  assert.deepEqual([reached.kind, reached.subject, reached.answers], ["budget", "2026-12", ["month", "extra"]]);
  assert.match(`${reached.title} ${reached.blocked} ${reached.evidence[0]!.text}`, /reached.*\$2\.51.*\$7\.50 spent of \$10\.00/);
  assert.match((await only({ spent: 1, chat: 9 })).evidence[0]!.text, /\$10\.00 spent of \$10\.00, \$9\.00 of it by the chat/);
  assert.match((await only({ budgets: [] })).title, /No budget for 2026-12/);

  const job = await only({ refused: 6 });
  assert.deepEqual([job.kind, job.subject, job.answers, job.evidence.length], ["job", "J-1", ["send-back"], 6]);
  assert.ok(job.evidence.some((e) => /check_failed: test 1 failed/.test(e.text) && e.url === "https://github.com/acme/game/pull/1"));
  for (const e of [mandate, reached, job]) assert.ok(e.blocked.length > 0);
});

test("a project that cannot be read is named, and does not hide the others", async () => {
  const s = source({ met: false, broken: true });
  const m = await readMailbox(s.source, NOW);
  assert.deepEqual([m.unread, m.entries.map((e) => e.project), s.failures.length], [["acme/broken"], [GAME], 1]);
});

test("an entry's ID changes with what it rests on, and not when the same check fails again", async () => {
  const id = async (w: World) => (await only(w)).id;
  assert.equal(await id({ met: false }), await id({ met: false, spent: 2 }));
  assert.notEqual(await id({ spent: 10 }), await id({ spent: 11 }));
  assert.notEqual(await id({ refused: 6 }), await id({ refused: 7 }));
});

test("the mandates, their owners and the waivers are read from the factory's own main", async () => {
  const files: Record<string, string> = { "enterprise/ER-001/requirement.json": readFileSync(new URL("../../enterprise/ER-001/requirement.json", import.meta.url), "utf8"), "adr/ADR-0099-x.md": "# ADR-0099: Small\n\nBinds: products\n\n## On products\n\n- ADR-0099-C1 It is small. [check: small]\n", "adr/ADR-0001-y.md": "# ADR-0001: Not for products\n", "enterprise/waivers.json": JSON.stringify([waiver()]) };
  const asked: string[] = [];
  const rules = githubRules({ factoryRepository: FACTORY, fetch: async (url: string, init: any) => {
    asked.push(url);
    assert.ok(!Object.keys(init.headers ?? {}).some((h) => h.toLowerCase() === "authorization"));
    if (url.includes("/git/trees/")) return { ok: true, status: 200, json: async () => ({ tree: Object.keys(files).map((path) => ({ path, sha: `sha-${path}` })) }) };
    return { ok: true, status: 200, text: async () => files[url.split("/main/")[1]!] };
  } });
  const r = await rules();
  assert.deepEqual([r.mandates.map((m) => m.id), [...r.owners], r.waivers.length], [["ER-001", "ADR-0099"], [["ER-001", "tjgionet"], ["ADR-0099", "owner"]], 1]);
  const n = asked.length;
  await rules();
  assert.equal(asked.length, n + 1, "a file that has not changed is not read again");
});

// ---- the answer ----

const question = { mandate: { id: "e", kind: "mandate", project: GAME, subject: "ER-001", owner: "tjgionet" }, budget: { id: "e", kind: "budget", project: GAME, subject: "2026-12" }, job: { id: "e", kind: "job", project: GAME, subject: "J-1", waiting: "a".repeat(32) } } as const;
const WAIVE = { answer: "waive", reason: "Old keys, revoked", expires: "2027-01-31" };
const change = (q: any, a: any, now = NOW) => { const c = answerChange(q, a, now); assert.ok(c.ok, JSON.stringify(c)); return c; };

test("an answer changes one thing: one waiver, one budget or one send-back", () => {
  assert.deepEqual([change(question.mandate, WAIVE).path, change(question.mandate, WAIVE).entry], ["enterprise/waivers.json", waiver()]);
  const { reason: _m, ...month } = change(question.budget, { answer: "month", usd: 20 }).entry as any;
  assert.deepEqual(month, { product: GAME, monthlyUsd: 20, from: "2026-12", approvedBy: "owner", on: "2026-12-26" });
  const { reason: _e, ...extra } = change(question.budget, { answer: "extra", usd: 5 }).entry as any;
  assert.deepEqual(extra, { product: GAME, extraUsd: 5, month: "2026-12", approvedBy: "owner", on: "2026-12-26" });
  assert.deepEqual(change(question.job, { answer: "send-back", reason: "Use one colour" }).entry, { product: GAME, job: "J-1", waiting: "a".repeat(32), approvedBy: "owner", reason: "Use one colour", on: "2026-12-26" });
  assert.notEqual(change(question.budget, { answer: "extra", usd: 5 }).sha256, change({ ...question.budget, id: "f" }, { answer: "extra", usd: 5 }).sha256, "the hash names the entry too");
  const why = (q: any, a: any) => { const c = answerChange(q, a, NOW); return c.ok ? "ok" : c.reason; };
  assert.equal(why(question.job, WAIVE), A.notAllowed);
  assert.equal(why(question.budget, { answer: "send-back", reason: "r" }), A.notAllowed);
  for (const usd of [0, -1, "5", 1.001, NaN, undefined]) assert.equal(why(question.budget, { answer: "extra", usd }), A.badAmount);
  for (const reason of ["", " ", 7, "a\u0000", "r".repeat(1001)]) assert.equal(why(question.mandate, { ...WAIVE, reason }), A.badReason);
  for (const expires of ["2026-12-26", "2020-01-01", "soon", "2027-02-30", undefined]) assert.equal(why(question.mandate, { ...WAIVE, expires }), A.badDay);
  assert.equal(why({ ...question.budget, subject: "2026-11" }, { answer: "extra", usd: 5 }), A.entryChanged, "last month's question");
});

function front(w: World = { met: false }, o: { noMailbox?: boolean; fails?: boolean } = {}) {
  const sent: any[] = [];
  const world = { now: w };
  const deps: any = {
    config: { ownerId: OWNER_ID, clientId: "Iv1.x", repository: FACTORY, modelId: "m" }, secrets: async () => ({ signingKey: KEY, clientSecret: "s".repeat(32) }),
    drafts: { get: async () => undefined, put: async () => {} }, states: { consume: async () => true }, model: () => { throw new Error("no model is called"); }, github: () => { throw new Error("GitHub is not called"); },
    now: () => NOW, newId: () => "x", log: () => {}, status: { source: source(w).source.open(GAME).status, repository: GAME, requiredChecks: ["integration"] },
    projects: { list: async () => [GAME], open: () => ({ ...source(world.now).source.open(GAME), results: {} }), budgets: async () => [budget()] },
    ...(o.noMailbox ? {} : { mailbox: async (now: Date) => { if (o.fails) throw new Error("down"); return readMailbox(source(world.now).source, now); } }),
    answer: async (r: any) => { sent.push(r); return { ok: true, pr: "https://github.com/x/y/pull/3" }; },
  };
  const session = issueSession(KEY, OWNER_ID, NOW);
  const call = async (method: string, path: string, x: { query?: Record<string, string>; body?: unknown; cookies?: string[]; type?: string } = {}) => {
    let head: any; let text = "";
    await frontApp(deps)({ rawPath: path, rawQueryString: "", queryStringParameters: x.query ?? {}, cookies: x.cookies ?? [`${COOKIE_NAME}=${session}`], headers: { "content-type": x.type ?? "application/json" }, isBase64Encoded: false,
      ...(x.body === undefined ? {} : { body: JSON.stringify(x.body) }), requestContext: { http: { method, path } } }, (h: any) => { head = h; return { write: (c: string) => { text += c; }, end: () => {} }; });
    return { status: head.statusCode as number, body: text, reason: (() => { try { return JSON.parse(text).reason; } catch { return undefined; } })() };
  };
  return { call, sent, session, world };
}

test("the factory manager sees every entry, its evidence and its answers, and both views say how many wait", async () => {
  const f = front({ met: false, refused: 6 });
  const page = (await f.call("GET", "/", { query: { view: "manager" } })).body;
  assert.deepEqual([...page.matchAll(/data-entry="[0-9a-f]{32}" data-kind="([a-z]+)"/g)].map((m) => m[1]), ["mandate", "job"]);
  assert.deepEqual([...page.matchAll(/data-answer="([a-z-]+)"/g)].map((m) => m[1]), ["waive", "send-back"]);
  assert.ok(page.includes(`href="${RUN}"`) && page.includes("No file holds a secret."));
  assert.equal((page.match(/<script\b/g) ?? []).length, 1);
  const owner = (await f.call("GET", "/", { query: { view: "owner" } })).body;
  for (const p of [page, owner]) assert.match(p, /data-view="manager"[^>]*>Factory manager \(<span data-waiting="2">2 waiting/);
  assert.ok(!owner.includes('id="mailbox"'));
  const down = (await front({}, { fails: true }).call("GET", "/", { query: { view: "manager" } })).body;
  assert.match(down, /could not be read/);
  assert.ok(!down.includes("data-waiting"), "a number that is not known is not shown");
});

test("an answer shows the exact change first, and reaches pusher only with that change's hash", async () => {
  const f = front();
  const entry = (await only({ met: false })).id;
  const shown = await f.call("POST", "/answer", { body: { entry, answer: WAIVE } });
  const { ok, path, change: text, sha256 } = JSON.parse(shown.body);
  assert.deepEqual([shown.status, ok, path, JSON.parse(text)], [200, true, "enterprise/waivers.json", waiver()]);
  assert.equal((await f.call("POST", "/answer", { body: { entry, answer: { ...WAIVE, expires: "2030-01-01" }, sha256 } })).reason, A.changedAfterApproval);
  assert.deepEqual(f.sent, []);
  const r = await f.call("POST", "/answer", { body: { entry, answer: WAIVE, sha256 } });
  assert.deepEqual(JSON.parse(r.body), { ok: true, pr: "https://github.com/x/y/pull/3" });
  assert.deepEqual([f.sent.length, (f.sent as any[])[0].session, (f.sent as any[])[0].sha256, (f.sent as any[])[0].answer.question], [1, f.session, sha256, { id: entry, kind: "mandate", project: GAME, subject: "ER-001", owner: "tjgionet" }]);
});

test("an answer to an entry that has changed, or without the owner's session, is refused", async () => {
  const f = front({ spent: 10 });
  const entry = (await only({ spent: 10 })).id;
  const body = { entry, answer: { answer: "extra", usd: 5 } };
  const { sha256 } = JSON.parse((await f.call("POST", "/answer", { body })).body);
  f.world.now = { spent: 11 };
  assert.deepEqual([(await f.call("POST", "/answer", { body: { ...body, sha256 } })).status, (await f.call("POST", "/answer", { body: { ...body, sha256 } })).reason], [409, A.entryChanged]);
  f.world.now = { spent: 10 };
  assert.equal((await f.call("POST", "/answer", { body: { ...body, sha256 }, cookies: [] })).status, 401);
  assert.equal((await f.call("POST", "/answer", { body: { ...body, sha256 }, cookies: [`${COOKIE_NAME}=${issueSession(KEY, 1, NOW)}`] })).status, 401);
  assert.equal((await f.call("POST", "/answer", { body: { ...body, sha256 }, type: "text/plain" })).status, 415);
  assert.equal((await f.call("POST", "/answer", { body: { ...body, entry: "0".repeat(32) } })).reason, A.entryChanged);
  assert.equal((await front({}, { fails: true }).call("POST", "/answer", { body })).status, 502);
  assert.equal((await front({}, { noMailbox: true }).call("POST", "/answer", { body })).status, 503);
  assert.deepEqual(f.sent, []);
});

test("the chat's model has no tool that answers", () => {
  assert.deepEqual(CHAT_TOOLS.map((t: any) => t.toolSpec.name), ["write_draft"]);
});

// ---- pusher ----

const asFile = (...entries: unknown[]) => JSON.stringify(entries, null, 2) + "\n";
function pusher(o: { main?: Record<string, string>; open?: string[] } = {}) {
  const calls: any[] = [];
  const client = async () => ({
    mainSha: async () => "a".repeat(40), fileExists: async () => { throw new Error("not an outcome"); },
    readMain: async (path: string) => (o.main?.[path] === undefined ? undefined : { text: o.main[path]!, sha: "blob1" }), openBranches: async () => o.open ?? [],
    createBranch: async (b: string) => void calls.push(["branch", b]), putFile: async (...a: any[]) => void calls.push(["put", ...a]), openPr: async (h: string) => { calls.push(["pr", h]); return "https://github.com/x/y/pull/4"; },
  });
  const app = pusherApp({ signingKey: async () => KEY, ownerId: OWNER_ID, repository: FACTORY, drafts: { get: async () => { throw new Error("no draft is read"); } }, github: client, projects: client, now: () => NOW, log: () => {} });
  return { calls, run: (q: any, a: any, e: any = {}) => app({ session: issueSession(KEY, OWNER_ID, NOW), answer: { question: q, answer: a }, sha256: change(q, a).sha256, ...e }) as Promise<any> };
}

test("an answer opens a pull request with exactly the change shown", async () => {
  for (const [q, a, file, path, main] of [[question.mandate, WAIVE, "waivers", "enterprise/waivers.json", undefined], [question.budget, { answer: "extra", usd: 5 }, "budgets", "enterprise/budgets.json", asFile(budget())], [question.job, { answer: "send-back", reason: "r" }, "send-backs", "enterprise/send-backs.json", undefined]] as const) {
    const c = change(q, a);
    const p = pusher(main === undefined ? {} : { main: { [path]: main } });
    assert.deepEqual(await p.run(q, a), { ok: true, pr: "https://github.com/x/y/pull/4" });
    const branch = `answer/${file}-${c.sha256.slice(0, 32)}`;
    assert.deepEqual(p.calls.map((x) => x[0]), ["branch", "put", "pr"]);
    assert.deepEqual(p.calls[1].slice(1, 4), [branch, path, main === undefined ? asFile(c.entry) : asFile(budget(), c.entry)]);
    assert.equal(p.calls[1][5], main === undefined ? undefined : "blob1", "over the version it read");
  }
  const old = waiver({ expires: "2026-12-01", reason: "before" }), other = waiver({ product: "acme/other" });
  assert.equal(withAnswer(asFile(old, other), change(question.mandate, WAIVE), NOW), asFile(other, waiver()), "a new waiver takes an expired one's place");
});

test("pusher trusts nothing it is told, and lets one change to a file wait at a time", async () => {
  const p = pusher();
  assert.equal((await p.run(question.mandate, WAIVE, { session: "x" })).reason, "no_valid_session");
  assert.equal((await p.run(question.mandate, WAIVE, { sha256: "0".repeat(64) })).reason, A.changedAfterApproval);
  assert.equal((await p.run(question.mandate, WAIVE, { answer: { question: question.mandate, answer: { ...WAIVE, expires: "2030-01-01" } } })).reason, A.changedAfterApproval);
  assert.equal((await p.run(question.mandate, WAIVE, { answer: null })).reason, A.badRequest);
  assert.deepEqual(p.calls, []);
  const own = `answer/waivers-${change(question.mandate, WAIVE).sha256.slice(0, 32)}`;
  for (const [open, main, reason] of [[[own], undefined, A.alreadyAnswered], [[`answer/waivers-${"b".repeat(32)}`], undefined, A.anotherWaits], [[], { "enterprise/waivers.json": asFile(waiver()) }, A.alreadyAnswered]] as const) {
    const q = pusher({ open: [...open], ...(main === undefined ? {} : { main }) });
    assert.equal((await q.run(question.mandate, WAIVE)).reason, reason);
    assert.deepEqual(q.calls, []);
  }
  assert.equal((await pusher({ open: [`project/${"b".repeat(32)}`] }).run(question.budget, { answer: "extra", usd: 5 })).reason, A.anotherWaits, "a new project changes the budgets too");
  assert.equal((await pusher({ open: [`answer/budgets-${"b".repeat(32)}`] }).run(question.mandate, WAIVE)).ok, true, "another file does not wait");
});

test("pusher's GitHub client writes only the file an answer's branch names, and sees which branches main lacks", async () => {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });
  const put: string[] = [];
  const merged = `answer/budgets-${"1".repeat(32)}`, waits = `answer/waivers-${"2".repeat(32)}`;
  const answer = (j: unknown) => ({ ok: true, status: 200, json: async () => j }) as any;
  const gh = githubAppClient({ appId: 1, privateKey, repository: FACTORY, now: () => NOW, fetch: (async (url: string, init: any = {}) => {
    if (url.endsWith("/installation")) return answer({ id: 1 });
    if (url.endsWith("/access_tokens")) return answer({ token: "t" });
    if (url.endsWith("/matching-refs/heads/answer/")) return answer([merged, waits, "answer/other"].map((b) => ({ ref: `refs/heads/${b}` })));
    if (url.endsWith("/matching-refs/heads/project/")) return answer([]);
    if (url.includes("/compare/main...")) return answer({ ahead_by: decodeURIComponent(url).endsWith(waits) ? 1 : 0 });
    if (init.method === "PUT") put.push(new URL(url).pathname);
    return answer({});
  }) as any });
  assert.deepEqual(await gh.openBranches!(), [waits]);
  await gh.putFile(waits, "enterprise/waivers.json", "[]\n", "m");
  assert.equal(put.length, 1);
  for (const [b, path] of [[waits, "enterprise/budgets.json"], [waits, "enterprise/ER-001/requirement.json"], [waits, "outcomes/x.md"], ["outcome/abc", "enterprise/waivers.json"], [`project/${"a".repeat(32)}`, "enterprise/waivers.json"], ["answer/x", "enterprise/waivers.json"], ["main", "enterprise/waivers.json"]] as const) {
    await assert.rejects(gh.putFile(b, path, "x", "m"), `${b} ${path}`);
  }
  assert.equal(put.length, 1);
});

// ---- the gate ----

const APP = "factory-console-tjgionet[bot]";
const SHA = "c".repeat(40);
const pull = (file: string, o: any = {}) => ({ number: 9, user: { login: APP }, head: { ref: `answer/${file}-${"a".repeat(32)}`, sha: SHA, repo: { full_name: FACTORY } }, base: { ref: "main" }, draft: false, ...o });
const commits = [{ sha: SHA, author: { login: APP }, committer: { login: "web-flow" }, commit: { verification: { verified: true } } }];
const checks = [{ name: "test", status: "completed", conclusion: "success" }];
const decide = (file: string, before: string | undefined, content: string, o: any = {}) =>
  decideAnswerPr({ pull: pull(file), files: [{ filename: `enterprise/${file}.json`, status: before === undefined ? "added" : "modified" }], commits, checks, before, content, ...o }, { appLogin: APP, repository: FACTORY, owners: OWNERS, now: NOW });

test("the gate merges a pull request that holds exactly one answer, and leaves any other", async () => {
  const w = change(question.mandate, WAIVE).entry, b = change(question.budget, { answer: "month", usd: 20 }).entry as any, s = change(question.job, { answer: "send-back", reason: "r" }).entry as any;
  assert.deepEqual(decide("waivers", undefined, asFile(w)), { merge: true });
  assert.deepEqual(decide("budgets", asFile(budget()), asFile(budget(), b)), { merge: true });
  assert.deepEqual(decide("send-backs", undefined, asFile(s)), { merge: true });
  const no = { merge: false, reason: G.notOneAnswer };
  for (const [name, file, before, content] of [
    ["two answers", "budgets", asFile(budget()), asFile(budget(), b, b)], ["an entry changed besides", "budgets", asFile(budget()), asFile(budget(500), b)], ["an entry removed", "budgets", asFile(budget()), asFile(b)],
    ["another reason", "budgets", asFile(budget()), asFile(budget(), { ...b, reason: "x" })], ["another month", "budgets", asFile(budget()), asFile(budget(), { ...b, from: "2026-01" })], ["the factory itself", "budgets", asFile(budget()), asFile(budget(), { ...b, product: FACTORY })],
    ["not by the mandate's owner", "waivers", undefined, asFile(waiver({ approvedBy: "someone" }))], ["no such mandate", "waivers", undefined, asFile(waiver({ mandate: "ER-999" }))], ["over already", "waivers", undefined, asFile(waiver({ expires: "2026-12-01" }))],
    ["over a waiver in force", "waivers", asFile(waiver()), asFile(waiver({ expires: "2030-01-01" }))], ["a field of its own", "send-backs", undefined, asFile({ ...s, note: "x" })], ["the same send-back twice", "send-backs", asFile(s), asFile(s, s)], ["not a list", "send-backs", undefined, "{}"], ["other spacing", "waivers", undefined, JSON.stringify([w])],
  ] as const) assert.deepEqual(decide(file, before, content), no, name);
  assert.deepEqual(decide("waivers", undefined, asFile(w), { files: [{ filename: "enterprise/budgets.json", status: "added" }] }), no, "not the file its branch names");
  assert.deepEqual(decide("waivers", undefined, asFile(w), { pull: pull("waivers", { user: { login: "someone" } }) }), { merge: false, reason: G.notConsoleApp });
  assert.deepEqual(decide("waivers", undefined, asFile(w), { checks: [{ name: "test", status: "completed", conclusion: "failure" }] }), { merge: false, reason: G.checksFailed });

  const merged: any[] = [];
  const gate = (main: string) => gateOutcomes({
    openPulls: async () => [pull("budgets")], files: async () => [{ filename: "enterprise/budgets.json", status: "modified" }], commits: async () => commits, checkRuns: async () => checks,
    content: async (_p: string, ref: string) => (ref === SHA ? asFile(budget(), b) : ref === "main" ? main : assert.fail(ref)), merge: async (n: number, sha: string) => void merged.push([n, sha]),
  } as any, { appLogin: APP, repository: FACTORY, log: () => {}, owners: OWNERS, now: NOW });
  assert.deepEqual((await gate(asFile(budget(6)))).left.map((l) => l.reason), [G.notOneAnswer], "main moved on since");
  assert.deepEqual([(await gate(asFile(budget()))).merged, merged], [[9], [[9, SHA]]]);
});

test("a send-back on main reaches the product's records once, and only while the job waits as it did", async () => {
  const g = product({ main: { "graph.md": GRAPH, [PRD_PATH]: PRD_NOW, "tests/J-1/scaffold.test.ts": "// J-1's tests\n" } });
  g.commitRecords(RECORDS_NOW, "the records as the factory left them");
  const files = () => g.recordsFiles()!;
  const status = { stateFile: async (f: string) => files()[`state/${f}`], actionsRuns: async () => [], productFile: async (f: string) => (f === "graph.md" ? GRAPH : f === PRD_PATH ? PRD_NOW : undefined), hasTests: async (j: string) => j === "J-1" };
  const box = () => readMailbox({ list: async () => [PRODUCT], budgets: async () => [{ ...budget(), product: PRODUCT }], rules: async () => ({ mandates: [], owners: new Map(), waivers: [] }), open: () => ({ status }), failed: (e) => assert.fail(String(e)) }, T0);
  const waiting = (await box()).entries;
  assert.deepEqual(waiting.map((e) => [e.kind, e.subject]), ["J-2", "J-3", "J-4", "J-5", "J-6"].map((j) => ["job", j]));
  const j2 = waiting[0]!;
  assert.match(j2.evidence[0]!.text, /^Challenge: ./);
  const decided = (e: typeof j2, waits = e.waiting!) => ({ ...change({ id: e.id, kind: "job", project: e.project, subject: e.subject, waiting: waits }, { answer: "send-back", reason: "Names are in scope" }, T0).entry });

  assert.deepEqual(await applySendBacks(appOptions(g), undefined, () => {}), { sent: [], failed: [] });
  assert.deepEqual(await applySendBacks(appOptions(g), asFile(decided(j2, "0".repeat(32))), () => {}), { sent: [], failed: [] }, "it waits on something else now");
  assert.deepEqual(await applySendBacks(appOptions(g), asFile({ ...decided(j2), on: "2026-10-01" }), () => {}), { sent: [], failed: [] }, "an old one");
  assert.deepEqual(writes(g), []);
  const text = asFile(decided(j2));
  assert.deepEqual(await applySendBacks(appOptions(g), text, () => {}), { sent: [`J-2 in ${PRODUCT}`], failed: [] });
  const head = g.world.refs[BRANCH];
  assert.equal(files()["state/nodes.jsonl"]!.split("\n").filter((l) => l.includes(`"kind":"${SEND_BACK_RECORD}"`)).length, 1);
  assert.deepEqual((await box()).entries.map((e) => e.subject), ["J-3", "J-4", "J-5", "J-6"]);
  assert.deepEqual(await applySendBacks(appOptions(g), text, () => {}), { sent: [], failed: [] }, "not again");
  assert.equal(g.world.refs[BRANCH], head);

  const yml = readFileSync(new URL("../../.github/workflows/send-backs.yml", import.meta.url), "utf8");
  assert.deepEqual(checkWorkflowText("send-backs.yml", yml), []);
  assert.match(yml, /node src\/gate\/send-backs-cli\.ts/);
});

// ---- telling the owner ----

function teller(o: { fails?: number } = {}) {
  const mail: { subject: string; text: string }[] = [];
  let state = { keys: [] as string[], version: 0 }, fails = o.fails ?? 0;
  const told = { read: async () => structuredClone(state), write: async (keys: readonly string[], version: number) => { if (version !== state.version) return false; state = { keys: [...keys], version: version + 1 }; return true; } };
  const send = async (subject: string, text: string) => { if (fails-- > 0) throw new Error("down"); mail.push({ subject, text }); };
  return { mail, tell: async (mailbox: any) => tellOwner({ mailbox, told, send, url: "https://console.example/", log: () => {} }) };
}

test("one email is sent per new entry, with a link to the console and nothing of the evidence", async () => {
  const t = teller();
  const both = await read({ met: false, spent: 10 });
  assert.equal(await t.tell(both), 2);
  assert.equal(await t.tell(both), 0);
  assert.equal(await t.tell(await read({ met: false, spent: 11 })), 0, "the same question with new evidence");
  for (const m of t.mail) {
    assert.match(m.text, /https:\/\/console\.example\/\?view=manager/);
    assert.match(m.subject, /^[\x20-\x7e]{1,99}$/);
    assert.doesNotMatch(m.text + m.subject, /ER-001-C1|abc1230|\$|actions\/runs/);
  }
  assert.equal(await t.tell({ entries: [], unread: [GAME] }), 0);
  assert.equal(await t.tell(both), 0, "a project that could not be read for a while is not new");
  await t.tell({ entries: [], unread: [] });
  assert.equal(await t.tell(both), 2, "one that was settled and is back is new");
});

test("an email that could not be sent is sent next time, and two at once send one", async () => {
  const t = teller({ fails: 1 });
  const m = await read({ met: false });
  assert.deepEqual([await t.tell(m), await t.tell(m), await t.tell(m), t.mail.length], [0, 1, 0, 1]);
  const u = teller();
  await Promise.all([u.tell(m), u.tell(m)]);
  assert.equal(u.mail.length, 1);
});

// ---- deployed ----

const ARN = "arn:aws:bedrock:us-east-1:123456789012:inference-profile/us.anthropic.claude-sonnet-4-6";
const make = (o: any = {}) => (factoryConsole({
  region: "us-east-1", accountId: "123456789012", modelIds: [ARN], frontReservedConcurrency: 2, pusher: { appId: 1 }, chatSpend: { agentSubject: "repo:acme@1/factory@2:environment:factory-agents" },
  front: { ownerId: OWNER_ID, clientId: "Iv1.x", repository: FACTORY, chatModelId: ARN, status: { repository: GAME, requiredChecks: ["integration"], ref: "factory-state", everyProject: true } }, ...o,
} as any) as any).Resources;

test("deployed, front may email the owner's topic and nothing new besides, and only the schedule asks it to", () => {
  const r = make({ mailbox: { email: "owner@example.com" } }), before = make();
  const statements = (role: any) => role.Properties.Policies.flatMap((p: any) => p.PolicyDocument.Statement).map((s: any) => JSON.stringify(s));
  assert.deepEqual(statements(r.FrontRole).filter((s: string) => !statements(before.FrontRole).includes(s)).map((s: string) => JSON.parse(s)), [{ Effect: "Allow", Action: "sns:Publish", Resource: { Ref: "MailboxTopic" } }]);
  assert.deepEqual(r.PusherRole, before.PusherRole);
  assert.deepEqual(r.MailboxSubscription.Properties, { Protocol: "email", Endpoint: "owner@example.com", TopicArn: { Ref: "MailboxTopic" } });
  assert.deepEqual(r.MailboxSchedulePermission.Properties, { Action: "lambda:InvokeFunction", FunctionName: { Ref: "FrontFunction" }, Principal: "events.amazonaws.com", SourceArn: { "Fn::GetAtt": ["MailboxSchedule", "Arn"] } });
  assert.throws(() => make({ mailbox: { email: "owner@example.com" }, chatSpend: undefined }), /chatSpend/);
  assert.throws(() => make({ mailbox: { email: "nobody" } }), /email/);
});

test("the deployed front lists and tells: its one file does both, and a request from the internet cannot make it tell", async () => {
  const items = new Map<string, any>();
  const published: { Message: string }[] = [];
  const command = (kind: string) => class { kind = kind; input: any; constructor(input: any) { this.input = input; } };
  const sdk: Record<string, any> = {
    "@aws-sdk/client-secrets-manager": { SecretsManagerClient: class { async send() { return { SecretString: KEY }; } }, GetSecretValueCommand: command("secret") },
    "@aws-sdk/client-dynamodb": { DynamoDBClient: class { async send(c: any) { if (c.kind === "get") return { Item: items.get(c.input.Key.id.S) }; if (c.kind === "put") items.set(c.input.Item.id.S, c.input.Item); return {}; } }, GetItemCommand: command("get"), PutItemCommand: command("put"), UpdateItemCommand: command("update") },
    "@aws-sdk/client-bedrock-runtime": { BedrockRuntimeClient: class {}, ConverseStreamCommand: command("model") },
    "@aws-sdk/client-sns": { SNSClient: class { async send(c: any) { published.push(c.input); } }, PublishCommand: command("publish") },
  };
  const factory: Record<string, string> = { "outcomes/play.md": `# Play\n\nPersonas: a player\nRepository: ${GAME}\n\nA card game.\n\n## Done when\n- Cards are dealt\n`, "enterprise/budgets.json": asFile(budget()), "enterprise/ER-001/requirement.json": JSON.stringify({ ...MANDATE, owner: "tjgionet" }) };
  const answer = (v: unknown) => (v === undefined ? { ok: false, status: 404, text: async () => "", json: async () => ({}) } : { ok: true, status: 200, text: async () => String(v), json: async () => v });
  const fetch = async (url: string) => {
    if (url.endsWith("/contents/outcomes")) return answer([{ name: "play.md" }]);
    if (url.includes("/git/trees/")) return answer({ tree: Object.keys(factory).map((path) => ({ path, sha: path })) });
    if (url.includes("/actions/runs")) return answer({ workflow_runs: [] });
    if (url.startsWith("https://api.github.com/")) return answer([]);
    if (url.includes(`${FACTORY}/main/`)) return answer(factory[url.split("/main/")[1]!]);
    if (url.includes(`${GAME}/main/`)) return answer(GAME_MAIN[url.split("/main/")[1]!]);
    return answer(records({ met: false })[url.split("/state/")[1]!]);
  };
  const f = make({ mailbox: { email: "owner@example.com" } }).FrontFunction.Properties;
  const env = Object.fromEntries(Object.entries(f.Environment.Variables).map(([k, v]) => [k, typeof v === "string" ? v : "x"]));
  const module = { exports: {} as any }, lines: string[] = [];
  vm.runInContext(f.Code.ZipFile, vm.createContext({
    module, exports: module.exports, fetch, Buffer, URL, URLSearchParams, TextEncoder, TextDecoder, setTimeout, structuredClone, process: { env },
    awslambda: { streamifyResponse: (fn: any) => fn, HttpResponseStream: { from(s: any, prelude: any) { s.prelude = prelude; return s; } } },
    require: (name: string) => { if (name in sdk) return sdk[name]; if (name === "node:crypto") return nodeCrypto; throw new Error(`front may not load ${name}`); },
    console: { log: (l: string) => void lines.push(String(l)), error: (l: string) => void lines.push(String(l)) },
  }), { filename: "index.js" });
  const invoke = async (event: any) => { const s: any = { text: "", write(c: any) { s.text += String(c); }, end() {} }; await module.exports.handler(event, s); return s; };
  const request = (cookies: string[]) => ({ tellOwner: "https://evil.example/", rawPath: "/", rawQueryString: "view=manager", queryStringParameters: { view: "manager" }, cookies, headers: {}, requestContext: { http: { method: "GET", path: "/" } } });
  assert.equal((await invoke(request([]))).prelude.statusCode, 401);
  const page = await invoke(request([`${COOKIE_NAME}=${issueSession(KEY, OWNER_ID, new Date())}`]));
  assert.match(page.text, /data-kind="mandate"/, lines.join(" "));
  assert.deepEqual(published, []);
  await invoke({ tellOwner: "https://console.example/" });
  const n = published.length;
  assert.ok(n >= 1 && (published as any[]).every((p) => p.Message.includes("https://console.example/?view=manager")), lines.join(" "));
  await invoke({ tellOwner: "https://console.example/" });
  assert.equal(published.length, n);
});
