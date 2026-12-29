// J-225 (ADR-0052 point 2): a search is told what went wrong, or says that it cannot tell.
//   src/search/fault.ts   nextFault(...) -> Fault with look: the jobs, commits and test files its records name; knownOf(fault), a hash
//   src/search/seen.ts    seenIn(fault, dir) -> the fault with the job's story, the test file and the change, from a checkout
//   src/search/variant-search.ts   an answer with cannot_tell is refused as "cannot_tell", with what is missing
//   src/store/variant-searches.ts  recordUntold, untoldFaults, checkUntold; src/gate/variant-records.ts records either report
//   src/gate/job-evidence.ts       a regression finding holds what the failing browser tests said, as tests
// No network: GitHub is faked and the checkout is a local one. Locked once merged (ADR-0005).
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { stalledSteps } from "../../src/coordinator/stalled.ts";
import { jobEvidence } from "../../src/gate/job-evidence.ts";
import { variantRecords } from "../../src/gate/variant-records.ts";
import { knownOf, nextFault } from "../../src/search/fault.ts";
import { SEEN_CHARS, seenIn } from "../../src/search/seen.ts";
import { searchVariants } from "../../src/search/variant-search.ts";
import { MemoryGraphStore } from "../../src/store/memory.ts";
import { openRegressions } from "../../src/store/regressions.ts";
import { checkUntold, recordUntold, untoldFaults, variantSearches } from "../../src/store/variant-searches.ts";
import { parseProductJobs, productStore } from "../../src/build-job/product-jobs.ts";
import { appOptions, BASE, github, GRAPH, line, PRD, PRD_PATH, PRODUCT, reader, TEST_CHECK, TYPECHECK_CHECK } from "../J-106/records-fake.ts";

const root = mkdtempSync(join(tmpdir(), "j-225-"));
after(() => rmSync(root, { recursive: true, force: true }));
const git = (dir: string, ...a: string[]) => execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...a], { encoding: "utf8" }).trim();
const SPEC = "tests/J-13/game.spec.ts";
/** A project where one commit added a test that fails, and later ones changed it; and a shallow clone, as the search has. */
function project(big = "") {
  const dir = mkdtempSync(join(root, "p-")), clone = mkdtempSync(join(root, "c-"));
  const commit = (message: string, files: Record<string, string>) => {
    for (const [p, text] of Object.entries(files)) { mkdirSync(dirname(join(dir, p)), { recursive: true }); writeFileSync(join(dir, p), text); }
    git(dir, "add", "."); git(dir, "commit", "-qm", message);
    return git(dir, "rev-parse", "HEAD");
  };
  git(dir, "init", "-q", "-b", "main"); git(dir, "config", "uploadpack.allowAnySHA1InWant", "true");
  commit("start", { "prd/PRD-001-game.md": "## Jobs\n\n### J-1 The board\nDrawn.\n\n### J-13 Hitting an obstacle\nThe ball turns.\n\n### J-14 Sound\nBeeps.\n", "src/ball.ts": "const old = 1;\n" });
  const at = commit("play the game", { [SPEC]: `expect(turned)\n${big}`, "src/ball.ts": "const fresh = 2;\n" });
  commit("later", { [SPEC]: "rewritten\n" });
  git(root, "clone", "-q", "--depth", "1", `file://${dir}`, clone);
  return { clone, at };
}
const lost = (commit: string, extra: object = {}) => ({ id: "f1", graph: "exploration" as const, kind: "regression-finding", title: "t", payload: { job: "J-13", commit, runLink: "https://github.com/acme/game/actions/runs/1/job/2", failing: [SPEC], ...extra } });
const storeWith = async (...nodes: any[]) => { const s = new MemoryGraphStore(); for (const n of nodes) await s.addNode(n); return s; };
const next = (s: MemoryGraphStore, followUp?: string) => nextFault(s, { product: "acme/game", decided: [], ...(followUp === undefined ? {} : { followUp }) });

test("a search is shown the job's story, the test as it was, and what the commit changed", async () => {
  const p = project();
  const seen = await seenIn((await next(await storeWith(lost(p.at))))!, p.clone);
  const by = (label: RegExp) => seen.about.find((a) => label.test(a.label))?.content ?? "";
  assert.match(by(/^the job J-13/), /^### J-13 Hitting an obstacle\nThe ball turns\.$/);
  assert.equal(by(/^the test file/), "expect(turned)");
  assert.match(by(/changed$/), /^play the game[\s\S]*-const old = 1;\n\+const fresh = 2;/);
  assert.ok(seen.about.some((a) => a.label === "what was seen"), "what the records say stays");

  const change = { id: "c1", graph: "exploration", kind: "test-change", payload: { pr: "https://github.com/acme/game/pull/1", commit: p.at, at: "2026-12-28T01:00:00Z", rules: [{ path: SPEC, rule: "own-unproven", evidence: "e" }] } };
  const wrong = await seenIn((await next(await storeWith(change)))!, p.clone);
  assert.ok(wrong.about.some((a) => a.content.includes("The ball turns.")) && wrong.about.some((a) => a.content.includes("+const fresh = 2;")), "and so for a locked test that was wrong");
});

test("what cannot be read is said, and a long file is said to be cut", async () => {
  const p = project("x".repeat(SEEN_CHARS));
  const gone = await seenIn((await next(await storeWith(lost("d".repeat(40)))))!, p.clone);
  assert.equal(gone.about.filter((a) => a.content === "It could not be read.").length, 2);
  const long = await seenIn((await next(await storeWith(lost(p.at))))!, p.clone);
  assert.match(long.about.find((a) => a.label.startsWith("the test file"))!.content, /cut here: 15 more characters$/);
  const odd = await next(await storeWith(lost(p.at, { job: "--x", failing: ["--output=x", "tests/J-13/../../x.ts"] })));
  assert.deepEqual(odd!.look, { jobs: [], at: [] }, "a record's words are not handed to git unchecked");
});

test("an answer that it cannot tell searches for nothing, whatever pattern comes with it", async () => {
  let searched = 0, asked = 0;
  const r = await searchVariants({
    fault: "a".repeat(32), title: "t", about: [], places: [{ repository: "acme/game", commit: "c".repeat(40), files: 1 }],
    grep: async () => { searched++; return []; }, around: async () => "",
    call: (async () => { asked++; return { output: JSON.stringify({ patterns: [{ pattern: "\\.spec\\.ts$", why: "placeholder" }], matches: [], cannot_tell: true, missing: "What the test\nsaid." }), tokens: 1, costUsd: 0 }; }) as any,
  });
  assert.deepEqual(r, { ok: false, reason: "cannot_tell", detail: "What the test said." });
  assert.deepEqual([searched, asked], [0, 1]);
});

test("a fault that could not be told is no search, and comes back only once more is known of it", async () => {
  const s = await storeWith(lost("e".repeat(40)));
  const f = (await next(s))!;
  await recordUntold(s, { fault: f.fault, title: f.title, known: knownOf(f), missing: "What the test said." }, new Date("2026-12-29T01:00:00Z"));
  assert.deepEqual([(await untoldFaults(s)).length, (await variantSearches(s)).length], [1, 0]);
  assert.equal(await next(s), undefined, "it is not paid for again as it is");
  assert.equal((await next(s, f.fault))?.fault, f.fault, "but the owner can name it");
  const more = await storeWith(lost("e".repeat(40), { tests: [{ file: SPEC, title: "t", project: "", message: "Expected 1" }] }));
  await recordUntold(more, { fault: f.fault, title: f.title, known: knownOf(f), missing: "m" }, new Date("2026-12-29T01:00:00Z"));
  assert.equal((await next(more))?.fault, f.fault);
  assert.throws(() => checkUntold({ fault: f.fault, title: "t", known: "x", missing: "m" }), /could not be told/);

  // Three such answers are not a step that shows nothing for its cost.
  for (const n of [1, 2, 3]) await s.recordRun({ runId: `https://github.com/acme/factory/actions/runs/${n}/attempts/1#searcher`, startedAt: new Date(`2026-12-29T00:0${n}:00Z`), endedAt: new Date(`2026-12-29T00:0${n}:30Z`), endedBy: "frontier-empty", agentVersion: "a".repeat(64), modelId: "m", tokens: 1, costUsd: 0, calls: 1 } as any);
  assert.deepEqual(await stalledSteps(s), []);
});

const J1 = "tests/J-1/scaffold.test.ts", J2 = "tests/J-2/board.spec.ts";
const RUN = "https://github.com/tjgionet/tictactoe/actions/runs/200/job/2001", TC = "https://github.com/tjgionet/tictactoe/actions/runs/200/job/2002";
function world() {
  const g = github({ main: { "graph.md": GRAPH, [PRD_PATH]: PRD, [J1]: "// J-1\n", [J2]: "// J-2\n", "src/main.ts": "export {};\n" },
    checks: { [BASE]: [TEST_CHECK({ html_url: RUN, completed_at: "2026-12-19T17:00:00Z", conclusion: "failure" }), TYPECHECK_CHECK({ html_url: TC, completed_at: "2026-12-19T17:00:00Z" })] } });
  const files: Record<string, string> = { "state/nodes.jsonl": "", "state/edges.jsonl": "", "state/evidence.jsonl": "" };
  for (const [job, t] of [["J-1", J1], ["J-2", J2]] as const) {
    files["state/nodes.jsonl"] += line({ op: "node", node: { id: t, graph: "exploration", kind: "test", title: t, status: "open", payload: { job } } });
    files["state/edges.jsonl"] += line({ op: "edge", edge: { src: t, dst: job, kind: "proves" } });
    for (const checkType of ["integration", "type_check"]) files["state/evidence.jsonl"] += line({ op: "evidence", evidence: { testNode: t, checkType, runAt: "2026-12-19T16:00:00.000Z", passed: true, commit: "c".repeat(40), runLink: "https://github.com/tjgionet/tictactoe/actions/runs/100/job/1000" } });
  }
  g.commitRecords(files, "earlier proofs");
  return g;
}

test("the record of a lost proof keeps what the failing tests said", async () => {
  const g = world();
  const report = JSON.stringify({ suites: [{ title: "J-2/board.spec.ts", file: "J-2/board.spec.ts", specs: [{ title: "nine squares", ok: false, tests: [{ projectName: "chromium", status: "unexpected", results: [{ status: "failed", error: { message: "Expected 9, received 8" } }] }] }] }] });
  const r = await jobEvidence(appOptions(g)).recordMain({ repository: PRODUCT, readReports: async () => ({ ok: true, files: { "playwright.json": report } }) });
  assert.ok(r.ok, JSON.stringify(r));
  assert.ok(r.regressions.includes("J-2"));
  const store = await productStore(parseProductJobs(GRAPH, (p) => (p === PRD_PATH ? PRD : undefined)), reader(g.recordsFiles()));
  const found = await openRegressions(store);
  assert.deepEqual(found.find((f) => f.payload!["job"] === "J-2")!.payload!["tests"], [{ file: J2, title: "nine squares", project: "chromium", message: "Expected 9, received 8" }]);
});

test("the gate records either report, and the search is handed what the project shows", async () => {
  const g = world();
  const gate = variantRecords(appOptions(g));
  const untold = { fault: "a".repeat(32), title: "t", known: "b".repeat(64), missing: "m" };
  assert.ok((await gate.record({ repository: PRODUCT, report: untold })).ok);
  assert.match(g.recordsFiles()!["state/nodes.jsonl"]!, /"untold-fault"/);
  const bad = await gate.record({ repository: PRODUCT, report: { ...untold, known: 1 } });
  assert.ok(!bad.ok && bad.reason === "bad_report");
  const cli = readFileSync(new URL("../../src/search/search-cli.ts", import.meta.url), "utf8");
  assert.match(cli, /seenIn\(fault, /);
  assert.match(cli, /known: knownOf\(fault\)/);
});
