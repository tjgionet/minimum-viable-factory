// J-192 (ADR-0014): a change to an approved outcome is approved from the conversation that wrote it. An approved file is
// never replaced: the change is the outcome's next version. The owner is shown the new file's name before they approve it.
// No network, AWS or GitHub calls. Locked once merged: an implementation pull request may not change it (ADR-0005).
//
// The implementation: src/console/version.ts (nextVersion, APPROVE_SAYS), src/console/pusher.ts, src/console/front.ts (its optional
// outcomes(path) reads an outcome on main, and /approve passes on the path the owner was shown), src/gate/outcome-merge.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { frontApp } from "../../src/console/front.ts";
import { APPROVE_SAYS } from "../../src/console/version.ts";
import { issueSession, COOKIE_NAME } from "../../src/console/session.ts";
import { newFileDiff, pusherApp, REFUSALS } from "../../src/console/pusher.ts";
import { decideOutcomePr } from "../../src/gate/outcome-merge.ts";

const KEY = "k".repeat(16) + "0123456789abcdefghijklmnopqrstuv", OWNER = 14298783, T0 = new Date("2026-12-28T12:00:00Z");
const ID = "3f2b8c1e-9a4d-4e2f-8b6a-1c2d3e4f5a6b", FACTORY = "tjgionet/minimum-viable-factory";
const outcome = (line: string, repository = "tjgionet/pong") => `# Pong\n\nPersonas: Child\nRepository: ${repository}\n\n## Done when\n- ${line}\n`;
const FIRST = outcome("The ball moves."), CHANGED = outcome("The ball moves faster every 20 seconds.");

/** GitHub as pusher sees it: main's files, and the branches there are. merge() is the gate's. */
function world(main: Record<string, string>, draft: { path: string; content: string }) {
  const branches = new Map<string, Record<string, string>>(), prs: string[] = [], lines: string[] = [];
  const github: any = {
    async mainSha() { return "a".repeat(40); },
    async fileExists(p: string) { return p in main; },
    async readMain(p: string) { return p in main ? { text: main[p], sha: "b".repeat(40) } : undefined; },
    async openBranches() { return []; },
    async createBranch(b: string) { if (branches.has(b)) { const e = new Error("exists"); e.name = "BranchExists"; throw e; } branches.set(b, {}); },
    async putFile(b: string, p: string, c: string) { branches.get(b)![p] = c; },
    async openPr(b: string) { prs.push(b); return `https://github.com/${FACTORY}/pull/${prs.length}`; },
  };
  const session = issueSession(KEY, OWNER, T0);
  const drafts: any = { async get(id: string) { return id === ID ? { id, conversation: [], updatedAt: "", ...draft } : undefined; }, async put() {} };
  const pusher = pusherApp({ signingKey: async () => KEY, ownerId: OWNER, repository: FACTORY, drafts, github: async () => github, projects: async () => github, now: () => T0, log: (l) => void lines.push(l) });
  const front = frontApp({
    config: { ownerId: OWNER, clientId: "Iv1.x", repository: FACTORY, modelId: "m" }, secrets: async () => ({ signingKey: KEY, clientSecret: "c".repeat(32) }),
    drafts, states: { async consume() { return true; } }, model: (() => { throw new Error("no model in this path"); }) as any, github: (() => ({})) as any,
    now: () => T0, newId: () => ID, log: (l: string) => void lines.push(l), approve: pusher as any, outcomes: async (p: string) => main[p],
  } as any);
  const call = async (method: string, path: string, body?: unknown) => {
    let head: any, text = "";
    await front({
      rawPath: path, queryStringParameters: { id: ID }, cookies: [`${COOKIE_NAME}=${session}`], headers: { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body), isBase64Encoded: false, requestContext: { http: { method, path } },
    }, (h: any) => { head = h; return { write: (c: string) => void (text += c), end: () => {} }; });
    return { status: head.statusCode as number, body: head.statusCode < 500 && text.startsWith("{") ? JSON.parse(text) : text };
  };
  const show = async () => (await call("GET", "/draft")).body;
  const approve = async (shown: any) => call("POST", "/approve", { draftId: shown.id, sha256: shown.sha256, path: shown.path });
  const merge = () => { for (const [b, files] of branches) if (prs.includes(b)) Object.assign(main, files); };
  return { main, draft, branches, prs, lines, show, approve, merge };
}

test("after a draft's pull request has merged, a changed draft is approved as the outcome's next version, and the earlier file stays", async () => {
  const w = world({}, { path: "outcomes/pong.md", content: FIRST });
  assert.equal((await w.approve(await w.show())).status, 200);
  w.merge();

  w.draft.content = CHANGED;
  const shown = await w.show();
  assert.equal(shown.path, "outcomes/pong-v2.md", "the owner is shown the name it will have");
  assert.equal(shown.diff, newFileDiff("outcomes/pong-v2.md", CHANGED));
  assert.equal((await w.approve(shown)).status, 200);
  assert.deepEqual(w.branches.get(w.prs[1]!), { "outcomes/pong-v2.md": CHANGED }, "one file, as shown");
  w.merge();
  assert.equal(w.main["outcomes/pong.md"], FIRST);

  w.draft.content = outcome("The ball never stops.");
  assert.equal((await w.show()).path, "outcomes/pong-v3.md");
});

test("a new conversation that saves under an approved outcome's name gets the next version too", async () => {
  const w = world({ "outcomes/pong.md": FIRST, "outcomes/pong-v2.md": CHANGED }, { path: "outcomes/pong-v2.md", content: outcome("It is loud.") });
  assert.equal((await w.show()).path, "outcomes/pong-v3.md");
});

test("while the first pull request is open, a second approval is refused", async () => {
  const w = world({}, { path: "outcomes/pong.md", content: FIRST });
  await w.approve(await w.show());
  w.draft.content = CHANGED;
  assert.deepEqual(await w.approve(await w.show()), { status: 409, body: { ok: false, reason: REFUSALS.alreadyOpen } });
  assert.equal(w.prs.length, 1);
});

test("nothing is opened for an outcome already approved as it is, or under the name of another project's", async () => {
  const same = world({ "outcomes/pong.md": FIRST }, { path: "outcomes/pong.md", content: FIRST });
  assert.deepEqual((await same.approve(await same.show())).body, { ok: false, reason: REFUSALS.alreadyExists });
  const other = world({ "outcomes/pong.md": outcome("It is chess.", "tjgionet/chess") }, { path: "outcomes/pong.md", content: FIRST });
  assert.deepEqual((await other.approve(await other.show())).body, { ok: false, reason: REFUSALS.nameTaken });
  assert.equal(same.prs.length + other.prs.length, 0);
});

test("a file name that is not the one the owner was shown is refused", async () => {
  const w = world({}, { path: "outcomes/pong.md", content: FIRST });
  const shown = await w.show();
  w.main["outcomes/pong.md"] = CHANGED; // merged from elsewhere since
  assert.deepEqual((await w.approve(shown)).body, { ok: false, reason: REFUSALS.changedAfterApproval });
  assert.deepEqual((await w.approve({ ...shown, path: undefined })).body, { ok: false, reason: REFUSALS.changedAfterApproval }, "no name was shown");
  assert.equal((await w.approve({ ...shown, path: "src/x.ts" })).status, 400);
  assert.equal(w.prs.length, 0);
});

test("the draft is still shown when main cannot be read", async () => {
  const w = world({}, { path: "outcomes/pong.md", content: FIRST });
  Object.defineProperty(w.main, "outcomes/pong.md", { get() { throw new Error("GitHub is down"); }, configurable: true });
  assert.equal((await w.show()).path, "outcomes/pong.md");
  assert.match(w.lines.join("\n"), /outcomes_failed/);
});

test("the gate merges a later version's pull request, and still no other branch", () => {
  const facts = (ref: string): any => ({
    pull: { number: 1, user: { login: "app[bot]" }, head: { ref, sha: "c".repeat(40), repo: { full_name: FACTORY } }, base: { ref: "main" } },
    files: [{ filename: "outcomes/pong-v2.md", status: "added" }], content: CHANGED, checks: [{ name: "test", status: "completed", conclusion: "success" }],
    commits: [{ sha: "c".repeat(40), author: { login: "app[bot]" }, committer: { login: "web-flow" }, commit: { verification: { verified: true } } }],
  });
  const decide = (ref: string) => decideOutcomePr(facts(ref), { appLogin: "app[bot]", repository: FACTORY }).merge;
  assert.equal(decide(`outcome/${ID}`), true);
  assert.equal(decide(`outcome/${ID}-v2`), true);
  for (const ref of [`outcome/${ID}-v1`, `outcome/${ID}-v2x`, `outcome/${ID}-2`, "outcome/pong-v2"]) assert.equal(decide(ref), false, ref);
});

test("each reason an approval is refused for has its meaning in words", () => {
  for (const code of [...Object.values(REFUSALS), "approval_not_set_up", "no_valid_session"]) {
    assert.match(APPROVE_SAYS[code] ?? "", /^[A-Z].{15,}\.$/, code);
    assert.ok(!APPROVE_SAYS[code]!.includes("_"), code);
  }
});
