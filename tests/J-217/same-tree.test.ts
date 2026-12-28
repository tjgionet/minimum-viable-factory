// J-217 (ADR-0032 point 1): a change the gate merged was tested whole on its pull request. If main then holds exactly those
// files, that run is main's evidence at once, and no one waits for main to test them again. Found 2026-12-28: a third of the
// time of Pong's J-8 was spent on that wait.
//   src/gate/same-tree.ts   testedAs(call, main) -> the merged pull request's commit whose checks speak for main, or undefined.
//     call(path) reads the product repository. It must be a merge of a head that already held its first parent, with the
//     same files as the merge.
//   src/gate/job-evidence.ts recordMain and src/coordinator/next-step-cli.ts ask it while main's own checks are not finished.
// No network calls: GitHub is faked. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { EVIDENCE_REFUSALS, jobEvidence } from "../../src/gate/job-evidence.ts";
import { testedAs } from "../../src/gate/same-tree.ts";
import { appOptions, BASE, github, GRAPH, HEAD, PRD, PRD_PATH, PRODUCT, TEST_CHECK, TYPECHECK_CHECK } from "../J-106/records-fake.ts";

const FIRST = "1".repeat(40), J1 = "tests/J-1/scaffold.test.ts";
const FILES = { "graph.md": GRAPH, [PRD_PATH]: PRD, [J1]: "// J-1\n" };
const PR_RUN = "https://github.com/tjgionet/tictactoe/actions/runs/700/job/7001", MAIN_RUN = "https://github.com/tjgionet/tictactoe/actions/runs/800/job/8001";
const running = [TEST_CHECK({ status: "in_progress", conclusion: null, completed_at: null }), TYPECHECK_CHECK()];

/** Main is a merge of HEAD. compare is how HEAD stands to main's first parent. */
function world(o: { head?: Record<string, string>; checks?: ReturnType<typeof TEST_CHECK>[]; main?: ReturnType<typeof TEST_CHECK>[]; compare?: string; parents?: string[] } = {}) {
  const g = github({ main: FILES, headFiles: o.head ?? FILES, checks: { [BASE]: o.main ?? running, [HEAD]: o.checks ?? [TEST_CHECK({ html_url: PR_RUN }), TYPECHECK_CHECK()] } });
  g.commits.set(BASE, { ...g.commits.get(BASE)!, parents: o.parents ?? [FIRST, HEAD] });
  const fetch = async (url: string, init?: any) => url.includes(`/compare/${FIRST}...${HEAD}`)
    ? new Response(JSON.stringify({ status: o.compare ?? "ahead" }), { status: 200 }) : g.fetch(url, init);
  const record = () => jobEvidence({ ...appOptions(g), fetch: fetch as any }).recordMain({ repository: PRODUCT, readReports: async () => ({ ok: false, detail: "none" }) });
  const call = (path: string) => fetch(`https://api.github.com/repos/${PRODUCT}${path}`);
  return { g, record, call };
}

test("a merge whose files its pull request tested is recorded at once from that run, as evidence at main's commit", async () => {
  const w = world();
  const r = await w.record();
  assert.ok(r.ok, JSON.stringify(r));
  const e = r.recorded.find((x) => x.testNode === J1 && x.checkType === "integration")!;
  assert.deepEqual([e.passed, e.commit, e.runLink], [true, BASE, PR_RUN]);
});

test("main's own run is used once it has finished", async () => {
  const r = await world({ main: [TEST_CHECK({ html_url: MAIN_RUN }), TYPECHECK_CHECK()] }).record();
  assert.ok(r.ok && r.recorded.some((e) => e.runLink === MAIN_RUN) && !r.recorded.some((e) => e.runLink === PR_RUN));
});

test("in every other case main's own checks are waited for", async () => {
  const cases: [string, Parameters<typeof world>[0]][] = [
    ["the merge holds other files than were tested", { head: { ...FILES, "src/x.ts": "export {};\n" } }],
    ["the pull request was behind main", { compare: "diverged" }],
    ["main's head is not a merge", { parents: [FIRST] }],
    ["the pull request's test failed", { checks: [TEST_CHECK({ conclusion: "failure" }), TYPECHECK_CHECK()] }],
    ["the pull request's test was skipped", { checks: [TEST_CHECK({ conclusion: "skipped" }), TYPECHECK_CHECK()] }],
    ["the pull request's test still runs", { checks: running }],
    ["the pull request has no type check", { checks: [TEST_CHECK()] }],
  ];
  for (const [why, o] of cases) {
    const w = world(o);
    const r = await w.record();
    assert.ok(!r.ok && r.reason === EVIDENCE_REFUSALS.checkMissing, `${why}: ${JSON.stringify(r)}`);
    assert.equal(await testedAs(w.call, BASE), undefined, why);
    assert.equal(w.g.recordsFiles(), undefined, `${why}: nothing is written`);
  }
  assert.equal(await testedAs(world().call, BASE), HEAD);
});

test("GitHub failing to answer means waiting, not an error", async () => {
  assert.equal(await testedAs(async () => new Response("", { status: 502 }), BASE), undefined);
  assert.equal(await testedAs(async () => { throw new Error("no network"); }, BASE), undefined);
});

test("the factory's next step does not wait for main's checks either", () => {
  const cli = readFileSync(new URL("../../src/coordinator/next-step-cli.ts", import.meta.url), "utf8");
  assert.match(cli, /import \{ testedAs \} from "\.\.\/gate\/same-tree\.ts"/);
  assert.match(cli, /await testedAs\(/);
});
