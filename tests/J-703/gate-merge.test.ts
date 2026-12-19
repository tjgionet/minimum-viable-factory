// J-703 (part B): the gate merges an approved outcome's pull request without a person (PRD-007, ADR-0014, ADR-0004).
// pusher opens the pull request only after the owner approves the exact file, and commits only those bytes. The gate
// merges a pull request when GitHub itself vouches that it is one of those: opened by the console app, on an
// outcome/<draft ID> branch into main from this repository, holding one commit authored by the app and committed and
// signed by GitHub itself (web-flow, as for every commit made through GitHub's API),
// adding one well-formed outcome file, with every check run passed. It never reads a pull request's description or
// title: text in a pull request is not evidence (J-101). Anything else is left alone, with its reason logged.
// No network: GitHub is injected.
// Locked once merged: an implementation pull request may not change it (ADR-0005).
//
// The implementation:
//   src/gate/outcome-merge.ts   OUTCOME_GATE_REASONS, decideOutcomePr(facts, { appLogin, repository }),
//                               gateOutcomes(github, { appLogin, repository, log }) -> { merged, left }
//   src/gate/outcome-merge-cli.ts  run by .github/workflows/gate-outcomes.yml with the workflow's own token
//   .github/workflows/gate-outcomes.yml  owner-started or scheduled, contents and pull-requests write, checks read
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { OUTCOME_GATE_REASONS as R, decideOutcomePr, gateOutcomes } from "../../src/gate/outcome-merge.ts";
import { checkWorkflowText } from "../../src/consistency/workflows.ts";

const REPO = "tjgionet/minimum-viable-factory";
const APP = "factory-console-tjgionet[bot]";
const DRAFT = "d5c55b7d-9cc0-45bd-97eb-ccf6445e45b1";
const SHA = "c".repeat(40);
// GitHub commits a file written through its API as itself (web-flow) and signs it; the author is the app that called.
const GITHUB = "web-flow";
const OUTCOME = "# Tic Tac Toe\n\nPersonas: Kids\nRepository: tjgionet/tictactoe\n\n## Done when\n- A child can play a game.\n";

// A pull request as GitHub lists it. Its description and title throw if read: the gate must not look at them.
function pull(o: Record<string, any> = {}) {
  const p: any = {
    number: 109,
    user: { login: APP },
    head: { ref: `outcome/${DRAFT}`, sha: SHA, repo: { full_name: REPO } },
    base: { ref: "main", repo: { full_name: REPO } },
    draft: false,
    ...o,
  };
  for (const field of ["body", "title"]) {
    Object.defineProperty(p, field, { get() { throw new Error(`the gate read a pull request's ${field}`); }, enumerable: false });
  }
  return p;
}

const facts = (o: Record<string, any> = {}) => {
  const p = pull(o.pull);
  return {
    pull: p,
    files: o.files ?? [{ filename: "outcomes/tic-tac-toe.md", status: "added" }],
    commits: o.commits ?? [{ sha: p.head.sha, author: { login: APP }, committer: { login: GITHUB }, commit: { verification: { verified: true } } }],
    content: o.content ?? OUTCOME,
    checks: o.checks ?? [{ name: "test", status: "completed", conclusion: "success" }],
  };
};
const decide = (f: any) => decideOutcomePr(f, { appLogin: APP, repository: REPO });

test("an approved outcome's pull request, with its checks passed, is merged", () => {
  assert.deepEqual(decide(facts()), { merge: true });
});

test("a pull request not opened by the console app is left alone", () => {
  for (const login of ["tjgionet", "someone[bot]", "factory-console-tjgionet", "dependabot[bot]"]) {
    assert.deepEqual(decide(facts({ pull: { user: { login } } })), { merge: false, reason: R.notConsoleApp }, login);
  }
});

test("only an outcome branch from this repository into main is merged", () => {
  assert.deepEqual(decide(facts({ pull: { head: { ref: "feature/x", sha: SHA, repo: { full_name: REPO } } } })), { merge: false, reason: R.notOutcomeBranch });
  assert.deepEqual(decide(facts({ pull: { head: { ref: "outcome/not-a-uuid", sha: SHA, repo: { full_name: REPO } } } })), { merge: false, reason: R.notOutcomeBranch });
  assert.deepEqual(decide(facts({ pull: { head: { ref: `outcome/${DRAFT}`, sha: SHA, repo: { full_name: "evil/fork" } } } })), { merge: false, reason: R.fromAnotherRepository });
  assert.deepEqual(decide(facts({ pull: { base: { ref: "factory-state", repo: { full_name: REPO } } } })), { merge: false, reason: R.notIntoMain });
  assert.deepEqual(decide(facts({ pull: { draft: true } })), { merge: false, reason: R.draft });
});

test("the pull request must add exactly one outcome file, and nothing else", () => {
  assert.deepEqual(decide(facts({ files: [] })), { merge: false, reason: R.notOneFile });
  assert.deepEqual(decide(facts({ files: [{ filename: "outcomes/a.md", status: "added" }, { filename: "src/x.ts", status: "added" }] })), { merge: false, reason: R.notOneFile });
  assert.deepEqual(decide(facts({ files: [{ filename: "outcomes/tic-tac-toe.md", status: "modified" }] })), { merge: false, reason: R.notAdded });
  assert.deepEqual(decide(facts({ files: [{ filename: "src/x.md", status: "added" }] })), { merge: false, reason: "path_not_allowed" });
  assert.deepEqual(decide(facts({ files: [{ filename: "outcomes/Bad_Name.md", status: "added" }] })), { merge: false, reason: "bad_name" });
});

test("the file must still be a well-formed outcome naming a product repository", () => {
  assert.deepEqual(decide(facts({ content: "# T\n\nno personas\n" })), { merge: false, reason: "not_an_outcome" });
  assert.deepEqual(decide(facts({ content: OUTCOME.replace("Repository: tjgionet/tictactoe", "Repository: tjgionet/minimum-viable-factory") })), { merge: false, reason: "no_repository" });
});

test("the pull request must hold exactly one commit, authored by the console app, committed and verified by GitHub", () => {
  const commit = { sha: SHA, author: { login: APP }, committer: { login: GITHUB }, commit: { verification: { verified: true } } };
  assert.deepEqual(decide(facts({ commits: [commit, { ...commit, sha: "d".repeat(40) }] })), { merge: false, reason: R.notOneCommit });
  assert.deepEqual(decide(facts({ commits: [{ ...commit, author: { login: "tjgionet" } }] })), { merge: false, reason: R.commitNotFromApp });
  assert.deepEqual(decide(facts({ commits: [{ ...commit, committer: null }] })), { merge: false, reason: R.commitNotFromApp });
  // Pushed over git rather than written through GitHub's API: not what pusher does.
  for (const login of [APP, "tjgionet", "someone-else"]) {
    assert.deepEqual(decide(facts({ commits: [{ ...commit, committer: { login } }] })), { merge: false, reason: R.commitNotFromApp }, login);
  }
  assert.deepEqual(decide(facts({ commits: [{ ...commit, commit: { verification: { verified: false } } }] })), { merge: false, reason: R.unverified });
  assert.deepEqual(decide(facts({ commits: [{ ...commit, sha: "d".repeat(40) }] })), { merge: false, reason: R.notOneCommit }, "the one commit is the head");
});

test("every check run must have passed, and the test check must be among them", () => {
  assert.deepEqual(decide(facts({ checks: [] })), { merge: false, reason: R.noTestCheck });
  assert.deepEqual(decide(facts({ checks: [{ name: "lint", status: "completed", conclusion: "success" }] })), { merge: false, reason: R.noTestCheck });
  assert.deepEqual(decide(facts({ checks: [{ name: "test", status: "in_progress", conclusion: null }] })), { merge: false, reason: R.checksPending });
  for (const conclusion of ["failure", "cancelled", "timed_out", "action_required", "stale"]) {
    assert.deepEqual(decide(facts({ checks: [{ name: "test", status: "completed", conclusion: "success" }, { name: "other", status: "completed", conclusion }] })), { merge: false, reason: R.checksFailed }, conclusion);
  }
});

// The gate as a whole, over a fake GitHub.
function fakeGitHub(pulls: Record<string, any>[]) {
  const merges: { number: number; sha: string }[] = [];
  const byNumber = new Map(pulls.map((f) => [f.pull.number, f]));
  return {
    merges,
    async openPulls() { return pulls.map((f) => f.pull); },
    async files(n: number) { return byNumber.get(n)!.files; },
    async commits(n: number) { return byNumber.get(n)!.commits; },
    async content(path: string, sha: string) {
      const f = [...byNumber.values()].find((x) => x.pull.head.sha === sha)!;
      assert.equal(path, f.files[0].filename, "the file is read at the head that was checked");
      return f.content;
    },
    async checkRuns(sha: string) { return [...byNumber.values()].find((f) => f.pull.head.sha === sha)!.checks; },
    async merge(n: number, sha: string) { merges.push({ number: n, sha }); },
  };
}

test("the gate merges each eligible pull request at the head it checked, leaves the rest, and logs every decision", async () => {
  const good = facts();
  const human = facts({ pull: { number: 110, user: { login: "tjgionet" }, head: { ref: "fix", sha: "e".repeat(40), repo: { full_name: REPO } } } });
  const pending = facts({ pull: { number: 111, head: { ref: `outcome/${DRAFT.replace("d5", "a5")}`, sha: "f".repeat(40), repo: { full_name: REPO } } }, checks: [{ name: "test", status: "queued", conclusion: null }] });
  const gh = fakeGitHub([good, human, pending]);
  const lines: string[] = [];
  const r = await gateOutcomes(gh, { appLogin: APP, repository: REPO, log: (l) => void lines.push(l) });
  assert.deepEqual(gh.merges, [{ number: 109, sha: SHA }], "merged only #109, pinned to the head that was checked");
  assert.deepEqual(r.merged, [109]);
  assert.deepEqual(r.left, [{ number: 110, reason: R.notConsoleApp }, { number: 111, reason: R.checksPending }]);
  const logged = lines.map((l) => JSON.parse(l));
  assert.deepEqual(logged.map((e) => [e.pr, e.outcome, e.reason ?? null]), [[109, "merged", null], [110, "left", R.notConsoleApp], [111, "left", R.checksPending]]);
  for (const e of logged) assert.equal(e.fn, "gate");
});

test("a pull request the console app did not open costs no further calls", async () => {
  let extra = 0;
  const gh = {
    async openPulls() { return [pull({ user: { login: "tjgionet" } })]; },
    async files() { extra++; return []; }, async commits() { extra++; return []; }, async content() { extra++; return ""; },
    async checkRuns() { extra++; return []; }, async merge() { extra++; },
  };
  await gateOutcomes(gh as any, { appLogin: APP, repository: REPO, log: () => {} });
  assert.equal(extra, 0);
});

// The workflow that runs it.
const WORKFLOW = new URL("../../.github/workflows/gate-outcomes.yml", import.meta.url);

test("the gate's workflow is owner-started or scheduled, holds only what merging needs, and passes the consistency check", () => {
  assert.ok(existsSync(WORKFLOW));
  const text = readFileSync(WORKFLOW, "utf8");
  assert.deepEqual(checkWorkflowText("gate-outcomes.yml", text), []);
  const on = text.slice(text.indexOf("\non:"), text.indexOf("\npermissions:"));
  assert.match(on, /workflow_dispatch:/);
  assert.match(on, /schedule:/);
  assert.doesNotMatch(on, /pull_request|push:|issue|workflow_run/);
  const perms = text.slice(text.indexOf("\npermissions:"), text.indexOf("\njobs:")).trim().split("\n").slice(1).map((l) => l.trim()).filter(Boolean).sort();
  assert.deepEqual(perms, ["checks: read", "contents: write", "pull-requests: write"]);
  assert.doesNotMatch(text, /secrets\./, "no secret: the workflow's own token merges");
  assert.doesNotMatch(text, /id-token/);
  assert.match(text, /node src\/gate\/outcome-merge-cli\.ts/);
  assert.match(text, /if: github\.repository == 'tjgionet\/minimum-viable-factory' && github\.actor == github\.repository_owner/);
});
