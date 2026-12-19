// J-103: the gate applies the product owner's revision of challenged jobs' criteria to the product repository, and
// merges it (PRD-001; ADR-0022 points 3, 5 and 6, ADR-0023 point 5, ADR-0004, H3). It trusts nothing the revise job
// hands it: before it writes, and again before it merges, it reads the product's main and records itself, and:
//   - refuses an app installed on all repositories or on this factory, a product it is not installed on, and this
//     factory repository; every write uses a token limited to the one product repository;
//   - refuses a PRD that is not the one graph.md links for the outcome, and a PRD on main that is no longer the text
//     the revision was built on (prd_moved);
//   - runs the revision check again with the challenges and proof it reads from the product's records: a proven job,
//     a job with no open criteria challenge, or any change outside the challenged jobs' criteria lists is refused,
//     and the jobs the patch names must be exactly the jobs it changes;
//   - writes exactly the one PRD file, never graph.md or the records, on its own revise/ branch, as one pull request;
//   - merges only that pull request, opened by its app, targeting main, changing exactly that file, still exactly the
//     revision, at the head commit it checked, once every check passed and one of them is the product's `test`.
// It never reads a pull request's title or body: the fake throws if it does. No network calls: GitHub is faked
// (tests/J-106/records-fake.ts); the key is generated at run time.
// Locked once merged: an implementation pull request may not change it (ADR-0005).
//
// The implementation is src/gate/revision-writer.ts. It exports:
//   REVISION_WRITER_REFUSALS  { installedOnFactory, allRepositories, factoryRepository: "factory_repository",
//     notGranted: "repository_not_granted", badProductGraph: "bad_product_graph", wrongPrd: "wrong_prd",
//     prdMoved: "prd_moved", badPatch: "bad_patch", notTheGatePr: "not_the_gate_pr", checkFailed: "check_failed",
//     mergeRefused: "merge_refused" }; besides these, refusals carry src/product-owner/revise.ts REVISE_REFUSALS.
//   revisionBranch(patch) -> "revise/prd-nnn-<12 hex of the new text's SHA-256>"
//   revisionWriter(gateAppOptions) -> { apply(patch) -> pull request URL (throws "<reason>: ..." when refused),
//                                       merge(prUrl, patch) -> { status: "merged", sha } | { status: "pending", detail }
//                                                              | { status: "refused", reason, detail } }
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { REVISION_WRITER_REFUSALS, revisionBranch, revisionWriter } from "../../src/gate/revision-writer.ts";
import { REVISE_REFUSALS, type RevisionPatch } from "../../src/product-owner/revise.ts";
import { applyAndMerge } from "../../src/gate/product-apply.ts";
import { appOptions, BASE, BOT, github, HEAD, TEST_CHECK, writes, type Fake } from "../J-106/records-fake.ts";
import { CHALLENGES, FACTORY, GRAPH, OUTCOME_FILE, PRD, PRD_PATH, PRODUCT, RECORDS } from "./tictactoe.ts";

const sha256 = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");
const blobSha = (s: string) => createHash("sha1").update(`blob ${s}`).digest("hex");
const MERGED = "d".repeat(40);
const LAST_J2 = "- Empty cells are visually distinct from marked cells\n";
const J2_NEW = "The child's X and the bot's O differ in both shape and colour, so a child can tell them apart at a glance";
const REVISED = PRD.replace(LAST_J2, `${LAST_J2}- ${J2_NEW}\n`);
const PR = `https://github.com/${PRODUCT}/pull/9`;

const revision = (o: Partial<RevisionPatch> = {}): RevisionPatch => ({
  repository: PRODUCT, outcome: OUTCOME_FILE, prd: PRD_PATH, basePrdSha256: sha256(PRD), jobs: ["J-2"], content: REVISED, ...o,
});

/** The product as the factory left it, with GitHub's merge endpoint, which the shared fake does not answer. */
function product(o: { records?: Record<string, string>; main?: Record<string, string> } = {}) {
  const g = github({ main: o.main ?? { "graph.md": GRAPH, [PRD_PATH]: PRD } });
  g.commitRecords(o.records ?? RECORDS, "the records as the factory left them");
  const merges: { path: string; body: any }[] = [];
  const fetch = async (url: string, init: any = {}) => {
    const res = await g.fetch(url, init);
    const path = new URL(url).pathname;
    if ((init.method ?? "GET") === "PUT" && /\/pulls\/\d+\/merge$/.test(path) && res.status === 404) {
      merges.push({ path, body: JSON.parse(init.body) });
      return new Response(JSON.stringify({ sha: MERGED, merged: true }), { status: 200 });
    }
    return res;
  };
  const writer = revisionWriter({ ...appOptions(g), fetch: fetch as any });
  return { g, merges, writer };
}

/** The pull request apply opened, as GitHub would show it once its head commit (HEAD) holds the revision. */
function opened(g: Fake, patch: RevisionPatch, o: { content?: string; files?: { filename: string; status: string }[]; pull?: object } = {}) {
  g.world.pulls["9"] = {
    number: 9, state: "open", merged: false, merge_commit_sha: null, merged_by: null, user: { login: BOT },
    base: { ref: "main" }, head: { ref: revisionBranch(patch), sha: HEAD, repo: { full_name: PRODUCT } },
    files: o.files ?? [{ filename: PRD_PATH, status: "modified" }], ...o.pull,
  };
  g.world.headFiles = { "graph.md": GRAPH, [PRD_PATH]: o.content ?? patch.content };
  g.world.checks[HEAD] = [TEST_CHECK()];
}

const closing = (id: string) => JSON.stringify({ op: "status", id, status: "superseded" }) + "\n";

test("the branch is revise/, the PRD's ID, and the new text's hash", () => {
  assert.equal(revisionBranch(revision()), `revise/prd-001-${sha256(REVISED).slice(0, 12)}`);
  assert.notEqual(revisionBranch(revision({ content: REVISED + "x" })), revisionBranch(revision()));
});

test("the gate writes exactly the PRD, on its own branch from main, as one pull request, with a token for the product only", async () => {
  const { g, writer } = product();
  const before = g.history();
  assert.equal(await writer.apply(revision()), PR);
  const w = writes(g);
  assert.equal(w.length, 3, JSON.stringify(w.map((c) => `${c.method} ${c.path}`)));
  const branch = revisionBranch(revision());
  assert.deepEqual([w[0]!.method, w[0]!.path, w[0]!.body], ["POST", `/repos/${PRODUCT}/git/refs`, { ref: `refs/heads/${branch}`, sha: BASE }]);
  assert.equal(w[1]!.method, "PUT");
  assert.equal(w[1]!.path, `/repos/${PRODUCT}/contents/${PRD_PATH.split("/").map(encodeURIComponent).join("/")}`);
  assert.equal(Buffer.from(w[1]!.body.content, "base64").toString("utf8"), REVISED);
  assert.equal(w[1]!.body.branch, branch);
  assert.equal(w[1]!.body.sha, blobSha(PRD), "it replaces main's PRD, not a file of the same name elsewhere");
  assert.deepEqual([w[2]!.method, w[2]!.path, w[2]!.body.head, w[2]!.body.base], ["POST", `/repos/${PRODUCT}/pulls`, branch, "main"]);
  assert.match(w[2]!.body.title, /^PRD-001: .*J-2/);
  for (const c of w) assert.ok(!c.auth.startsWith("Bearer ey"), "every write uses an installation token, not the app's JWT");
  const tokenRequests = g.calls.filter((c) => c.path.endsWith("/access_tokens") && c.body?.repositories);
  assert.ok(tokenRequests.length > 0);
  for (const t of tokenRequests) {
    assert.deepEqual(t.body.repositories, ["tictactoe"]);
    assert.deepEqual(t.body.permissions, { contents: "write", pull_requests: "write", checks: "read" });
  }
  assert.deepEqual(g.history(), before, "the records branch is not touched");
  assert.ok(!w.some((c) => c.path.includes("graph.md")));
});

test("the gate merges its own unchanged pull request at the head it checked, once the product's test check passed", async () => {
  const { g, merges, writer } = product();
  const patch = revision();
  await writer.apply(patch);
  opened(g, patch);
  assert.deepEqual(await writer.merge(PR, patch), { status: "merged", sha: MERGED });
  assert.equal(merges.length, 1);
  assert.deepEqual(merges[0], { path: `/repos/${PRODUCT}/pulls/9/merge`, body: { sha: HEAD, merge_method: "merge" } });
});

test("applyAndMerge applies a revision and merges it, waiting while the checks run", async () => {
  const { g, merges, writer } = product();
  const patch = revision();
  const sleeps: number[] = [];
  const r = await applyAndMerge({
    writer: {
      apply: async (p: RevisionPatch) => {
        const url = await writer.apply(p);
        opened(g, p);
        g.world.checks[HEAD] = [TEST_CHECK({ status: "in_progress", conclusion: null })];
        return url;
      },
      merge: writer.merge,
    },
    patch, attempts: 5, pollMs: 7,
    sleep: async (ms) => { sleeps.push(ms); g.world.checks[HEAD] = [TEST_CHECK()]; },
  });
  assert.deepEqual(r, { status: "merged", pr: PR, sha: MERGED });
  assert.deepEqual(sleeps, [7]);
  assert.equal(merges.length, 1);
});

test("the gate refuses, writing nothing, an install on all repositories or on this factory, or a product it may not write", async () => {
  const all = product();
  all.g.world.installations = [{ id: 41, selection: "all", repositories: [PRODUCT] }];
  await assert.rejects(all.writer.apply(revision()), (e: Error) => e.message.startsWith(REVISION_WRITER_REFUSALS.allRepositories));
  assert.equal(writes(all.g).length, 0);

  const factory = product();
  factory.g.world.installations = [{ id: 41, selection: "selected", repositories: [PRODUCT, FACTORY] }];
  await assert.rejects(factory.writer.apply(revision()), (e: Error) => e.message.startsWith(REVISION_WRITER_REFUSALS.installedOnFactory));
  assert.equal(writes(factory.g).length, 0);

  const other = product();
  await assert.rejects(other.writer.apply(revision({ repository: "tjgionet/other-product" })), (e: Error) => e.message.startsWith(REVISION_WRITER_REFUSALS.notGranted));
  await assert.rejects(other.writer.apply(revision({ repository: FACTORY })), (e: Error) => e.message.startsWith(REVISION_WRITER_REFUSALS.factoryRepository));
  await assert.rejects(other.writer.apply(revision({ repository: FACTORY.toUpperCase() })), (e: Error) => e.message.startsWith(REVISION_WRITER_REFUSALS.factoryRepository));
  assert.equal(writes(other.g).length, 0);
});

test("the gate refuses a revision of the wrong PRD, or of a PRD that moved on main since it was built", async () => {
  const cases: [ReturnType<typeof product>, RevisionPatch, string][] = [
    [product(), revision({ outcome: "outcomes/other.md" }), REVISION_WRITER_REFUSALS.wrongPrd],
    [product(), revision({ prd: "prd/PRD-002-other.md" }), REVISION_WRITER_REFUSALS.wrongPrd],
    [product(), revision({ basePrdSha256: sha256(PRD + "\n") }), REVISION_WRITER_REFUSALS.prdMoved],
    [product({ main: { "graph.md": GRAPH, [PRD_PATH]: PRD.replace("Nine cells", "Nine squares") } }), revision(), REVISION_WRITER_REFUSALS.prdMoved],
    [product({ main: { [PRD_PATH]: PRD } }), revision(), REVISION_WRITER_REFUSALS.badProductGraph],
    [product({ main: { "graph.md": GRAPH } }), revision(), REVISION_WRITER_REFUSALS.badProductGraph],
  ];
  for (const [p, patch, reason] of cases) {
    await assert.rejects(p.writer.apply(patch), (e: Error) => e.message.startsWith(reason), reason);
    assert.equal(writes(p.g).length, 0, reason);
  }
});

test("the gate checks the revision again with the challenges and proof it reads from the product's records", async () => {
  const j1 = PRD.replace("- The project has an index.html, a main JS/TS entry point, and a CSS file at known paths\n",
    "- The project has an index.html, a main JS/TS entry point, and a CSS file at known paths\n- It starts in under a second\n");
  const j3 = REVISED.replace("- The board state updates immediately after a tap\n", "- The board state updates immediately after a tap\n- No taps count after the game ends\n");
  const cases: [ReturnType<typeof product>, RevisionPatch, string][] = [
    [product({ records: { ...RECORDS, "state/nodes.jsonl": RECORDS["state/nodes.jsonl"] + closing(CHALLENGES["J-2"][0]) } }), revision(), REVISE_REFUSALS.notChallenged],
    [product({ records: {} }), revision(), REVISE_REFUSALS.notChallenged],
    [product(), revision({ content: j1, jobs: ["J-1"] }), REVISE_REFUSALS.provenJob],
    [product(), revision({ content: REVISED.replace("### J-2 Render a 3×3 game board", "### J-2 Render a board") }), REVISE_REFUSALS.outsideCriteria],
    [product(), revision({ content: REVISED.replace("Requires: J-1. Anchors: `src/`, `index.html`.", "Requires: J-1. Anchors: `src/`, `tests/`.") }), REVISE_REFUSALS.outsideCriteria],
    [product(), revision({ content: PRD }), REVISE_REFUSALS.unchangedCriteria],
    [product(), revision({ jobs: ["J-2", "J-3"] }), REVISION_WRITER_REFUSALS.badPatch],
    [product(), revision({ jobs: ["J-3"] }), REVISION_WRITER_REFUSALS.badPatch],
    [product(), revision({ content: j3, jobs: ["J-3", "J-2"] }), REVISION_WRITER_REFUSALS.badPatch],
    [product(), revision({ prd: "prd/no-id.md" }), REVISION_WRITER_REFUSALS.badPatch],
  ];
  for (const [p, patch, reason] of cases) {
    await assert.rejects(p.writer.apply(patch), (e: Error) => e.message.startsWith(`${reason}:`), reason);
    assert.equal(writes(p.g).length, 0, reason);
  }
  // Two challenged jobs at once, named in the PRD's order, are applied.
  const both = product();
  assert.equal(await both.writer.apply(revision({ content: j3, jobs: ["J-2", "J-3"] })), PR);
});

test("the gate merges nothing but its own pull request, unchanged, with exactly the PRD in it", async () => {
  const patch = revision();
  const cases: [string, (g: Fake) => void, string?][] = [
    ["closed", (g) => opened(g, patch, { pull: { state: "closed" } })],
    ["someone else's", (g) => opened(g, patch, { pull: { user: { login: "tjgionet" } } })],
    ["not into main", (g) => opened(g, patch, { pull: { base: { ref: "develop" } } })],
    ["another branch", (g) => opened(g, patch, { pull: { head: { ref: "revise/prd-001-000000000000", sha: HEAD, repo: { full_name: PRODUCT } } } })],
    ["from a fork", (g) => opened(g, patch, { pull: { head: { ref: revisionBranch(patch), sha: HEAD, repo: { full_name: "someone/tictactoe" } } } })],
    ["from a deleted fork", (g) => opened(g, patch, { pull: { head: { ref: revisionBranch(patch), sha: HEAD, repo: null } } })],
    ["graph.md too", (g) => opened(g, patch, { files: [{ filename: "graph.md", status: "modified" }, { filename: PRD_PATH, status: "modified" }] })],
    ["a test too", (g) => opened(g, patch, { files: [{ filename: PRD_PATH, status: "modified" }, { filename: "tests/J-2/board.test.ts", status: "added" }] })],
    ["the PRD added, not changed", (g) => opened(g, patch, { files: [{ filename: PRD_PATH, status: "added" }] })],
    ["another file", (g) => opened(g, patch, { files: [{ filename: "prd/PRD-002-x.md", status: "modified" }] })],
    ["no files", (g) => opened(g, patch, { files: [] })],
    ["changed after the gate wrote it", (g) => opened(g, patch, { content: REVISED.replace(J2_NEW, "Anything") })],
  ];
  for (const [what, setup] of cases) {
    const { g, merges, writer } = product();
    await writer.apply(patch);
    setup(g);
    const r = await writer.merge(PR, patch);
    assert.equal(r.status, "refused", what);
    assert.equal(r.status === "refused" && r.reason, REVISION_WRITER_REFUSALS.notTheGatePr, what);
    assert.equal(merges.length, 0, what);
  }
  const { g, merges, writer } = product();
  await writer.apply(patch);
  opened(g, patch);
  for (const url of [`https://github.com/tjgionet/other-product/pull/9`, `https://github.com/${PRODUCT}/issues/9`, `${PR}/files`]) {
    const r = await writer.merge(url, patch);
    assert.equal(r.status === "refused" && r.reason, REVISION_WRITER_REFUSALS.notTheGatePr, url);
  }
  assert.equal(merges.length, 0);
});

test("the gate merges only once the product's checks passed, and one of them is test", async () => {
  const patch = revision();
  const run = async (checks: ReturnType<typeof TEST_CHECK>[]) => {
    const { g, merges, writer } = product();
    await writer.apply(patch);
    opened(g, patch);
    g.world.checks[HEAD] = checks;
    return { r: await writer.merge(PR, patch), merges };
  };
  const failed = await run([TEST_CHECK({ conclusion: "failure" })]);
  assert.equal(failed.r.status === "refused" && failed.r.reason, REVISION_WRITER_REFUSALS.checkFailed);
  const otherFailed = await run([TEST_CHECK(), { name: "lint", status: "completed", conclusion: "cancelled" }]);
  assert.equal(otherFailed.r.status === "refused" && otherFailed.r.reason, REVISION_WRITER_REFUSALS.checkFailed);
  const running = await run([TEST_CHECK({ status: "in_progress", conclusion: null })]);
  assert.equal(running.r.status, "pending");
  const stillRunning = await run([TEST_CHECK(), { name: "lint", status: "in_progress", conclusion: null }]);
  assert.equal(stillRunning.r.status, "pending");
  assert.match(stillRunning.r.status === "pending" ? stillRunning.r.detail : "", /lint/);
  const none = await run([]);
  assert.equal(none.r.status, "pending");
  const noTest = await run([{ name: "lint", status: "completed", conclusion: "success" }]);
  assert.equal(noTest.r.status, "pending");
  const skippedTest = await run([TEST_CHECK({ conclusion: "skipped" })]);
  assert.equal(skippedTest.r.status, "pending");
  for (const x of [failed, otherFailed, running, stillRunning, none, noTest, skippedTest]) assert.equal(x.merges.length, 0);
  const ok = await run([TEST_CHECK(), { name: "lint", status: "completed", conclusion: "neutral" }]);
  assert.equal(ok.r.status, "merged");
});

test("before it merges, the gate checks main and the records again: a moved PRD or a closed challenge stops it", async () => {
  const patch = revision();
  const moved = product();
  await moved.writer.apply(patch);
  opened(moved.g, patch);
  moved.g.world.main[PRD_PATH] = PRD.replace("Nine cells", "Nine squares");
  const m = await moved.writer.merge(PR, patch);
  assert.equal(m.status === "refused" && m.reason, REVISION_WRITER_REFUSALS.prdMoved);
  assert.equal(moved.merges.length, 0);

  const dismissed = product();
  await dismissed.writer.apply(patch);
  opened(dismissed.g, patch);
  const files = dismissed.g.recordsFiles()!;
  dismissed.g.commitRecords({ ...files, "state/nodes.jsonl": files["state/nodes.jsonl"] + closing(CHALLENGES["J-2"][0]) });
  const d = await dismissed.writer.merge(PR, patch);
  assert.equal(d.status === "refused" && d.reason, REVISE_REFUSALS.notChallenged);
  assert.equal(dismissed.merges.length, 0);
});
