// J-703 (part A): approving an outcome opens a pull request through deterministic code (PRD-007, ADR-0014, ADR-0021
// points 4 and 5, ADR-0022). pusher runs no model. It takes the owner's session, a draft ID and the hash of what the
// owner was shown, checks the draft in code, and opens a pull request that adds exactly that file under outcomes/.
// It never writes to main and never merges: the gate merges (part B, with the gate's merge workflow).
// No network, AWS or GitHub calls: GitHub, the drafts table and the clock are injected.
// Locked once merged: an implementation pull request may not change it (ADR-0005).
//
// The implementation is src/console/pusher.ts. It exports:
//   MAX_OUTCOME_BYTES
//   REFUSALS                                   the reason codes, defined in code (ADR-0015)
//   sha256Hex(text) -> string
//   checkDraft(draft | undefined, approvedSha, factoryRepository) -> { ok: true, path, content, title, repository } | { ok: false, reason }
//   newFileDiff(path, content) -> string      the unified diff the owner is shown: the whole file, added
//   openOutcomePr({ draftId, sha256, path, content, title, github }) -> Promise<{ ok: true, pr } | { ok: false, reason }>
//   pusherApp({ signingKey(), ownerId, repository, drafts, github(), now, log }) -> (event) -> Promise<result>
// An outcome is outcomes/<kebab-name>.md with a "# Title", a "Personas:" line, a "Repository: owner/name" line
// naming its product's repository (ADR-0022), and a "## Done when" list.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { MAX_OUTCOME_BYTES, REFUSALS, sha256Hex, checkDraft, newFileDiff, openOutcomePr, pusherApp } from "../../src/console/pusher.ts";
import { issueSession, REASONS } from "../../src/console/session.ts";

const KEY = "k".repeat(16) + "0123456789abcdefghijklmnopqrstuv";
const OWNER = 14298783;
const T0 = new Date("2026-12-19T12:00:00Z");
const DRAFT_ID = "3f2b8c1e-9a4d-4e2f-8b6a-1c2d3e4f5a6b";
const OUTCOME = [
  "# Harry Potter trivia",
  "",
  "Personas: Hardcore fan",
  "Repository: tjgionet/hp-trivia",
  "",
  "A five-question trivia game in the browser.",
  "",
  "## Done when",
  "- A fan can answer five hard questions and see their score.",
  "- Each answer shows at once whether it was right.",
  "",
].join("\n");
const draft = (o: Record<string, unknown> = {}) => ({ id: DRAFT_ID, path: "outcomes/harry-potter-trivia.md", content: OUTCOME, conversation: [], updatedAt: T0.toISOString(), ...o });
const SHA = createHash("sha256").update(OUTCOME).digest("hex");
const FACTORY = "tjgionet/minimum-viable-factory";
// The factory's own repository is passed in: an outcome may not name it as its product (ADR-0022).
const check = (d: any, sha: string) => checkDraft(d, sha, FACTORY);

test("the hash is the SHA-256 of the file's exact bytes, in hex", () => {
  assert.equal(sha256Hex(OUTCOME), SHA);
});

test("a well-formed outcome draft, approved as shown, passes", () => {
  const r = check(draft(), SHA);
  assert.ok(r.ok);
  assert.equal(r.ok && r.path, "outcomes/harry-potter-trivia.md");
  assert.equal(r.ok && r.content, OUTCOME);
  assert.equal(r.ok && r.title, "Harry Potter trivia");
  assert.equal(r.ok && r.repository, "tjgionet/hp-trivia");
});

test("an outcome changed after the owner saw it is refused", () => {
  const changed = draft({ content: OUTCOME.replace("five hard", "ten easy") });
  assert.deepEqual(check(changed, SHA), { ok: false, reason: REFUSALS.changedAfterApproval });
  assert.deepEqual(check(draft(), SHA.toUpperCase()), { ok: false, reason: REFUSALS.changedAfterApproval }, "the hash is compared exactly");
  assert.deepEqual(check(draft(), ""), { ok: false, reason: REFUSALS.changedAfterApproval });
});

test("a draft that writes outside outcomes/ is refused", () => {
  for (const path of ["prd/PRD-009-x.md", "src/index.ts", ".github/workflows/x.yml", "tests/J-1/x.test.ts", "README.md", "/outcomes/x.md", "outcomes/../src/x.md", "outcomesx/a.md"]) {
    assert.deepEqual(check(draft({ path }), SHA), { ok: false, reason: REFUSALS.pathNotAllowed }, path);
  }
});

test("a draft that misnames its file is refused", () => {
  for (const path of ["outcomes/Harry-Potter.md", "outcomes/harry potter.md", "outcomes/harry_potter.md", "outcomes/x.txt", "outcomes/.md", "outcomes/-x.md", "outcomes/x-.md", "outcomes/a/b.md", "outcomes/x.md.md"]) {
    assert.deepEqual(check(draft({ path }), SHA), { ok: false, reason: REFUSALS.badName }, path);
  }
});

test("a draft over the size cap is refused", () => {
  assert.ok(MAX_OUTCOME_BYTES >= 4096 && MAX_OUTCOME_BYTES <= 65536);
  const big = OUTCOME + "x".repeat(MAX_OUTCOME_BYTES);
  assert.deepEqual(check(draft({ content: big }), sha256Hex(big)), { ok: false, reason: REFUSALS.tooLarge });
  const multibyte = OUTCOME + "é".repeat(Math.ceil((MAX_OUTCOME_BYTES - OUTCOME.length) / 2) + 1);
  assert.ok(multibyte.length <= MAX_OUTCOME_BYTES, "under the cap in characters");
  assert.deepEqual(check(draft({ content: multibyte }), sha256Hex(multibyte)), { ok: false, reason: REFUSALS.tooLarge }, "the cap is in bytes");
});

test("a draft that is not an outcome, or names no product repository, is refused", () => {
  const without = (re: RegExp) => OUTCOME.split("\n").filter((l) => !re.test(l)).join("\n");
  for (const [content, reason] of [
    [without(/^# /), REFUSALS.notAnOutcome],
    [without(/^Personas:/), REFUSALS.notAnOutcome],
    [OUTCOME.replace(/^## Done when[\s\S]*$/m, ""), REFUSALS.notAnOutcome],
    [without(/^Repository:/), REFUSALS.noRepository],
    [OUTCOME.replace("tjgionet/hp-trivia", "not a repo"), REFUSALS.noRepository],
    [OUTCOME.replace("tjgionet/hp-trivia", "tjgionet/minimum-viable-factory"), REFUSALS.noRepository],
  ] as const) {
    assert.deepEqual(check(draft({ content }), sha256Hex(content)), { ok: false, reason }, reason);
  }
});

test("a missing draft, or one with nothing drafted yet, is refused", () => {
  assert.deepEqual(check(undefined, SHA), { ok: false, reason: REFUSALS.noDraft });
  assert.deepEqual(check(draft({ path: undefined, content: undefined }), SHA), { ok: false, reason: REFUSALS.noDraft });
});

test("the owner is shown the whole file as an added file", () => {
  const d = newFileDiff("outcomes/harry-potter-trivia.md", "a\nb\n");
  assert.equal(d, "--- /dev/null\n+++ b/outcomes/harry-potter-trivia.md\n@@ -0,0 +1,2 @@\n+a\n+b\n");
  assert.equal(newFileDiff("outcomes/x.md", "one line, no newline"), "--- /dev/null\n+++ b/outcomes/x.md\n@@ -0,0 +1 @@\n+one line, no newline\n\\ No newline at end of file\n");
});

// A fixture of the GitHub calls pusher makes, recording each.
function fakeGitHub(o: { exists?: string[] } = {}) {
  const calls: string[] = [];
  const branches = new Set<string>();
  const files = new Map<string, string>();
  const prs: { head: string; title: string; body: string }[] = [];
  return {
    calls, branches, files, prs,
    async mainSha() { calls.push("mainSha"); return "a".repeat(40); },
    async fileExists(path: string) { calls.push(`exists ${path}`); return (o.exists ?? []).includes(path); },
    async createBranch(branch: string, sha: string) {
      calls.push(`branch ${branch} ${sha.slice(0, 4)}`);
      if (branches.has(branch)) { const e = new Error("exists"); e.name = "BranchExists"; throw e; }
      branches.add(branch);
    },
    async putFile(branch: string, path: string, content: string, message: string) { calls.push(`put ${branch} ${path}`); files.set(`${branch}:${path}`, content); void message; },
    async openPr(head: string, title: string, body: string) { calls.push(`pr ${head}`); prs.push({ head, title, body }); return `https://github.com/tjgionet/minimum-viable-factory/pull/${200 + prs.length}`; },
  };
}

test("a valid approval opens one pull request that adds exactly the approved file, on its own branch", async () => {
  const gh = fakeGitHub();
  const r = await openOutcomePr({ draftId: DRAFT_ID, sha256: SHA, path: "outcomes/harry-potter-trivia.md", content: OUTCOME, title: "Harry Potter trivia", github: gh });
  assert.deepEqual(r, { ok: true, pr: "https://github.com/tjgionet/minimum-viable-factory/pull/201" });
  const branch = `outcome/${DRAFT_ID}`;
  assert.deepEqual(gh.calls, ["exists outcomes/harry-potter-trivia.md", "mainSha", `branch ${branch} aaaa`, `put ${branch} outcomes/harry-potter-trivia.md`, `pr ${branch}`]);
  assert.deepEqual([...gh.files], [[`${branch}:outcomes/harry-potter-trivia.md`, OUTCOME]], "one file, the exact approved bytes");
  assert.match(gh.prs[0]!.title, /Harry Potter trivia/);
  assert.ok(gh.prs[0]!.body.includes(DRAFT_ID) && gh.prs[0]!.body.includes(SHA), "the PR records the draft and the approved hash");
});

test("an outcome file that already exists on main is refused, and nothing is written", async () => {
  const gh = fakeGitHub({ exists: ["outcomes/harry-potter-trivia.md"] });
  const r = await openOutcomePr({ draftId: DRAFT_ID, sha256: SHA, path: "outcomes/harry-potter-trivia.md", content: OUTCOME, title: "t", github: gh });
  assert.deepEqual(r, { ok: false, reason: REFUSALS.alreadyExists });
  assert.ok(!gh.calls.some((c) => c.startsWith("branch") || c.startsWith("put") || c.startsWith("pr")));
});

test("approving the same draft twice opens one pull request", async () => {
  const gh = fakeGitHub();
  const args = { draftId: DRAFT_ID, sha256: SHA, path: "outcomes/harry-potter-trivia.md", content: OUTCOME, title: "t", github: gh };
  assert.equal((await openOutcomePr(args)).ok, true);
  assert.deepEqual(await openOutcomePr(args), { ok: false, reason: REFUSALS.alreadyOpen });
  assert.equal(gh.prs.length, 1);
});

// pusher as a whole: session, draft, checks, pull request, one log line.
function app(o: { session?: unknown; stored?: any } = {}) {
  const gh = fakeGitHub();
  const lines: string[] = [];
  const run = pusherApp({
    signingKey: async () => KEY,
    ownerId: OWNER,
    repository: FACTORY,
    drafts: { async get(id: string) { return id === DRAFT_ID ? (o.stored === undefined ? draft() : o.stored) : undefined; } },
    github: async () => gh,
    now: () => T0,
    log: (l: string) => void lines.push(l),
  });
  return { gh, lines, run };
}

test("pusher opens the pull request for the owner's approval, and logs the action with its draft and result", async () => {
  const a = app();
  const r = await a.run({ session: issueSession(KEY, OWNER, T0), draftId: DRAFT_ID, sha256: SHA });
  assert.deepEqual(r, { ok: true, pr: "https://github.com/tjgionet/minimum-viable-factory/pull/201" });
  assert.equal(a.lines.length, 1);
  const e = JSON.parse(a.lines[0]!);
  assert.deepEqual(e, { fn: "pusher", event: "approve", draft: DRAFT_ID, outcome: "opened", pr: "https://github.com/tjgionet/minimum-viable-factory/pull/201" });
});

test("pusher refuses a request with no session, an expired one, or a forged one, before reading the draft or calling GitHub", async () => {
  for (const [session, reason] of [
    [undefined, REASONS.noSession],
    [issueSession(KEY, OWNER, new Date(T0.getTime() - 2 * 3600 * 1000)), REASONS.expiredSession],
    [issueSession("x".repeat(48), OWNER, T0), REASONS.badSignature],
    [issueSession(KEY, 999, T0), REASONS.notOwner],
  ] as const) {
    const a = app();
    const r = await a.run({ session, draftId: DRAFT_ID, sha256: SHA });
    assert.equal(r.ok, false);
    assert.equal(a.gh.calls.length, 0);
    const lines = a.lines.map((l) => JSON.parse(l));
    assert.equal(lines.length, 1);
    assert.equal(lines[0].fn, "pusher");
    assert.equal(lines[0].reason, reason);
  }
});

test("pusher refuses a draft that fails its checks, logs why, and calls GitHub not at all", async () => {
  const a = app({ stored: draft({ path: "src/evil.ts" }) });
  const r = await a.run({ session: issueSession(KEY, OWNER, T0), draftId: DRAFT_ID, sha256: SHA });
  assert.deepEqual(r, { ok: false, reason: REFUSALS.pathNotAllowed });
  assert.equal(a.gh.calls.length, 0);
  assert.deepEqual(JSON.parse(a.lines[0]!), { fn: "pusher", event: "approve", draft: DRAFT_ID, outcome: "refused", reason: REFUSALS.pathNotAllowed });
});

test("pusher refuses a malformed request before anything else", async () => {
  for (const bad of [{ draftId: "../x", sha256: SHA }, { draftId: DRAFT_ID, sha256: "not-hex" }, { draftId: DRAFT_ID }, {}]) {
    const a = app();
    const r = await a.run({ session: issueSession(KEY, OWNER, T0), ...bad });
    assert.deepEqual(r, { ok: false, reason: REFUSALS.badRequest }, JSON.stringify(bad));
    assert.equal(a.gh.calls.length, 0);
  }
});

test("pusher's reason codes are defined in code and distinct", () => {
  const codes = Object.values(REFUSALS);
  assert.equal(new Set(codes).size, codes.length);
  for (const c of codes) assert.match(c, /^[a-z_]+$/);
});
