// J-706: the result is presented when an outcome is proven (PRD-007; ADR-0021, ADR-0022).
// For each outcome in the product repository's graph.md, the console works out whether every one of its jobs is
// proven, by the proof query (J-201) through the J-705 status, never by graph.md's Status column. When all are, it
// shows what was delivered and links to the merged changes and the release, and to a deployed preview when the outcome
// describes a web app. Otherwise it shows the unproven jobs and no result. No network: the source is a fixture.
// Locked once merged: an implementation pull request may not change it (ADR-0005).
//
// The implementation is src/console/result.ts. It exports:
//   interface ResultSource {
//     productFile(path) -> Promise<string | undefined>   "graph.md" or "prd/<name>.md" in the product repository
//     outcomeFile(path) -> Promise<string | undefined>   "outcomes/<name>.md" in the factory repository
//     mergedPulls() -> Promise<{ number, title, url, headSha, mergeCommitSha: string | null, mergedAt (ISO) }[]>
//     releases() -> Promise<{ tag, name, url, publishedAt (ISO) }[]>                published, not drafts or prereleases
//   }
//   outcomeResults(source, status: FactoryStatus) -> Promise<Results>, JSON-ready:
//     { repository: status.repository,
//       outcomes: [{ outcome: "outcomes/<name>.md", title, prds: ["PRD-nnn"], jobs: [{ id, title, proven }],
//                    unproven: [job ids], delivered: boolean,
//                    reason: null | "no_jobs" | "jobs_unproven" | "outcome_missing" | "other_repository",
//                    result: null | { summary: [the outcome's Done when items],
//                                     changes: [{ job, pulls: [{ number, title, url, mergedAt }], commits: [sha] }],
//                                     release: { tag, name, url, publishedAt } | null, preview: string | null } }] }
//     Outcomes are graph.md's Outcomes rows grouped by their Factory outcome cell (backticks allowed), in order of
//     first appearance. An outcome's jobs are the "### <job id> <title>" sections of its PRD files, linked from the
//     ID cell. A job is proven only if status says so (a job with no records is not). An outcome is delivered when
//     its file reads (with the outcome parser), its "Repository:" line names status.repository (letter case aside),
//     and it has jobs, every one proven. Then:
//       changes: per job, the merged pulls whose headSha or mergeCommitSha is a commit of the job's passing latest
//         runs (status evidence of the required check types); those commits that match no pull are in commits.
//       release: the earliest release published at or after the outcome's last change: the latest of each job's
//         matched pulls' mergedAt, or, for a job with no matched pull, its passing runs' runAt. Null if none.
//       preview: the outcome's "Preview:" line, if it is an https URL with no user name or password; else null.
//         An outcome describes a web app exactly when it has such a line.
//     Pulls and releases are read only when some outcome is delivered.
//   renderResults(results) -> string: an HTML <section id="results">. Every value is escaped. Each outcome is an
//     <article data-outcome="<file>" data-state="delivered" | "undelivered">. An undelivered outcome lists each
//     unproven job as an element with data-unproven="<id>", and has no data-change, data-release or data-preview.
//     A delivered one shows its title, summary and jobs, each change as <a data-change href=...> (a pull's url, or
//     https://github.com/<repository>/commit/<sha>), the release as <a data-release href=...>, the preview as
//     <a data-preview href=...>. Only https://github.com/ URLs are linked, apart from the preview.
//   resultsUnavailable() -> string: a <section id="results"> saying the results are unavailable.
import { test } from "node:test";
import assert from "node:assert/strict";
import { outcomeResults, renderResults, resultsUnavailable } from "../../src/console/result.ts";
import { statusFromRecords } from "../../src/console/status.ts";
import { FileGraphStore } from "../../src/store/file.ts";
import { provenJobIds } from "../../src/proof/proven.ts";
import {
  fixtureState, statusSource, resultSource, at, T0, REPO, REQ, C1, C2, C3, C6, PR, RELEASE, PREVIEW, PREVIEW_ESCAPED,
  HOSTILE_JOB_TITLE, HOSTILE_DONE, HOSTILE_PR_TITLE, OUTCOME_FILES, PLAY_MD, PRD_FILES, PULLS, RELEASES,
} from "./fixture.ts";

const C9 = "9c9c9c9c9c9c9c9c9c9c9c9c9c9c9c9c9c9c9c9c";

async function setUp(o: Parameters<typeof resultSource>[0] = {}) {
  const dir = await fixtureState();
  const status = await statusFromRecords(statusSource(dir), { repository: REPO, requiredChecks: REQ, now: T0 });
  const r = resultSource(o);
  const results = await outcomeResults(r.source, status);
  return { dir, status, r, results, html: renderResults(results) };
}

const byFile = (results: any, file: string) => results.outcomes.find((o: any) => o.outcome === file);

/** The rendered article of one outcome. */
function article(html: string, file: string): string {
  const start = html.indexOf(`<article data-outcome="${file}"`);
  assert.ok(start >= 0, `no article for ${file}`);
  const end = html.indexOf("</article>", start);
  assert.ok(end > start);
  return html.slice(start, end + "</article>".length);
}
const attr = (html: string, name: string) => [...html.matchAll(new RegExp(`<a\\b[^>]*\\b${name}\\b[^>]*>`, "g"))].map((m) => m[0]);
const href = (tag: string) => /href="([^"]*)"/.exec(tag)?.[1];

// The PRD-007 test for J-706, first half: a fixture outcome with all jobs proven shows its links.
test("an outcome whose jobs are all proven shows what was delivered, its merged changes, its release and its preview", async () => {
  const { results, html } = await setUp();
  assert.equal(results.repository, REPO);
  const play = byFile(results, "outcomes/play.md");
  assert.equal(play.delivered, true);
  assert.equal(play.reason, null);
  assert.deepEqual(play.prds, ["PRD-001"]);
  assert.deepEqual(play.jobs, [{ id: "J-1", title: "Start a game", proven: true }, { id: "J-2", title: HOSTILE_JOB_TITLE, proven: true }]);
  assert.deepEqual(play.unproven, []);
  assert.deepEqual(play.result.summary, ["A child can start a game with one tap", HOSTILE_DONE]);
  assert.deepEqual(play.result.changes, [
    { job: "J-1", pulls: [{ number: 11, title: HOSTILE_PR_TITLE, url: PR(11), mergedAt: at(4.5).toISOString() }], commits: [] },
    { job: "J-2", pulls: [{ number: 12, title: "Show the board", url: PR(12), mergedAt: at(3.5).toISOString() }], commits: [] },
  ]);
  assert.equal(play.result.release.tag, "v1.0.0", "the first release after the last merge");
  assert.equal(play.result.release.url, RELEASE("v1.0.0"));
  assert.equal(play.result.preview, PREVIEW);

  const a = article(html, "outcomes/play.md");
  assert.match(a, /^<article data-outcome="outcomes\/play\.md" data-state="delivered"/);
  assert.deepEqual(attr(a, "data-change").map(href), [PR(11), PR(12)]);
  assert.deepEqual(attr(a, "data-release").map(href), [RELEASE("v1.0.0")]);
  assert.deepEqual(attr(a, "data-preview").map(href), [PREVIEW_ESCAPED]);
  assert.doesNotMatch(a, /data-unproven/);
  assert.match(a, /A child can start a game with one tap/);
  assert.match(a, /J-1/);
  assert.match(a, /J-2/);
});

// The PRD-007 test for J-706, second half: with one job unproven, it shows that job and no result.
test("an outcome with one job unproven shows that job and no result, though graph.md says it is proven", async () => {
  const { results, html } = await setUp();
  const extras = byFile(results, "outcomes/extras.md");
  assert.equal(extras.delivered, false);
  assert.equal(extras.reason, "jobs_unproven");
  assert.deepEqual(extras.unproven, ["J-4"]);
  assert.deepEqual(extras.jobs.map((j: any) => [j.id, j.proven]), [["J-3", true], ["J-4", false]]);
  assert.equal(extras.result, null);

  const a = article(html, "outcomes/extras.md");
  assert.match(a, /^<article data-outcome="outcomes\/extras\.md" data-state="undelivered"/);
  assert.deepEqual([...a.matchAll(/data-unproven="([^"]+)"/g)].map((m) => m[1]), ["J-4"]);
  assert.match(a, /Sound effects/);
  for (const name of ["data-change", "data-release", "data-preview"]) assert.doesNotMatch(a, new RegExp(name), name);
  assert.ok(!a.includes(PR(13)), "the proven job's merged change is not shown");
  assert.ok(!a.includes("preview.example.com"), "no preview");
  assert.ok(!a.includes("/releases/"), "no release");
});

test("job states are the proof query's, for every job of every outcome", async () => {
  const { dir, results } = await setUp();
  const proven = new Set(await provenJobIds(await FileGraphStore.open(dir), REQ, T0));
  const seen: string[] = [];
  for (const o of results.outcomes) {
    for (const j of o.jobs) {
      assert.equal(j.proven, proven.has(j.id), j.id);
      seen.push(j.id);
    }
    assert.deepEqual(o.unproven, o.jobs.filter((j: any) => !proven.has(j.id)).map((j: any) => j.id));
  }
  assert.deepEqual(seen, ["J-1", "J-2", "J-3", "J-4", "J-6"]);
  assert.ok(!proven.has("J-4"), "the fixture's J-4 is unproven");
});

test("outcomes are graph.md's, in its order, and one that names another repository has no result", async () => {
  const { results, html } = await setUp();
  assert.deepEqual(results.outcomes.map((o: any) => o.outcome), ["outcomes/play.md", "outcomes/extras.md", "outcomes/elsewhere.md"]);
  const elsewhere = byFile(results, "outcomes/elsewhere.md");
  assert.deepEqual(elsewhere.unproven, []);
  assert.equal(elsewhere.delivered, false);
  assert.equal(elsewhere.reason, "other_repository");
  assert.equal(elsewhere.result, null);
  const a = article(html, "outcomes/elsewhere.md");
  assert.match(a, /data-state="undelivered"/);
  for (const name of ["data-change", "data-release", "data-preview"]) assert.doesNotMatch(a, new RegExp(name), name);
  assert.ok(!a.includes(PR(14)));
});

test("an outcome's rows are grouped: two PRDs for one outcome make one outcome with both PRDs' jobs", async () => {
  const graph = (await import("./fixture.ts")).GRAPH_MD.replace("`outcomes/extras.md`", "outcomes/play.md");
  const { results } = await setUp({ graph });
  assert.deepEqual(results.outcomes.map((o: any) => o.outcome), ["outcomes/play.md", "outcomes/elsewhere.md"]);
  const play = byFile(results, "outcomes/play.md");
  assert.deepEqual(play.prds, ["PRD-001", "PRD-002"]);
  assert.deepEqual(play.jobs.map((j: any) => j.id), ["J-1", "J-2", "J-3", "J-4"]);
  assert.deepEqual(play.unproven, ["J-4"]);
  assert.equal(play.delivered, false);
  assert.equal(play.result, null);

  // A job listed by two of an outcome's PRDs is one job.
  const prds = { ...PRD_FILES, "prd/PRD-002-extras.md": PRD_FILES["prd/PRD-002-extras.md"]! + "\n### J-1 Start a game\nRequires: none.\n\n- a criterion\n" };
  const twice = byFile((await setUp({ graph, prds })).results, "outcomes/play.md");
  assert.deepEqual(twice.jobs.map((j: any) => j.id), ["J-1", "J-2", "J-3", "J-4"]);
});

test("a job the PRD lists but the records do not know is unproven", async () => {
  const prds = { ...PRD_FILES, "prd/PRD-001-play.md": PRD_FILES["prd/PRD-001-play.md"]! + "\n### J-9 Not built yet\nRequires: none.\n\n- a criterion\n" };
  const { results, html } = await setUp({ prds });
  const play = byFile(results, "outcomes/play.md");
  assert.deepEqual(play.unproven, ["J-9"]);
  assert.equal(play.delivered, false);
  assert.equal(play.reason, "jobs_unproven");
  assert.deepEqual([...article(html, "outcomes/play.md").matchAll(/data-unproven="([^"]+)"/g)].map((m) => m[1]), ["J-9"]);
});

test("an outcome with no jobs, or whose file is missing, has no result", async () => {
  const empty = { ...PRD_FILES, "prd/PRD-001-play.md": "# PRD-001: Play a game\n\n## Jobs\n" };
  const a = byFile((await setUp({ prds: empty })).results, "outcomes/play.md");
  assert.equal(a.delivered, false);
  assert.equal(a.reason, "no_jobs");
  assert.equal(a.result, null);

  const missing = { ...OUTCOME_FILES };
  delete missing["outcomes/play.md"];
  const m = await setUp({ outcomes: missing });
  const b = byFile(m.results, "outcomes/play.md");
  assert.equal(b.delivered, false);
  assert.equal(b.reason, "outcome_missing");
  assert.equal(b.result, null);
  assert.equal(b.title, "Play a game", "the title falls back to graph.md's Outcome cell");
  assert.match(article(m.html, "outcomes/play.md"), /data-state="undelivered"/);

  const unreadable = { ...OUTCOME_FILES, "outcomes/play.md": "no title, no personas\nRepository: acme/widget\n" };
  assert.equal(byFile((await setUp({ outcomes: unreadable })).results, "outcomes/play.md").reason, "outcome_missing");
});

test("a commit that matches no merged pull request is linked as a commit, and the release follows its run", async () => {
  const releases = [{ tag: "v0.1.0", name: "v0.1.0", url: RELEASE("v0.1.0"), publishedAt: at(9).toISOString() }, ...RELEASES];
  const { results, html } = await setUp({ pulls: [], releases });
  const play = byFile(results, "outcomes/play.md");
  assert.equal(play.delivered, true);
  assert.deepEqual(play.result.changes, [{ job: "J-1", pulls: [], commits: [C1] }, { job: "J-2", pulls: [], commits: [C2] }]);
  // J-1 last passed 5 hours before T0, J-2 4 hours before: the first release at or after that is v0.9.0.
  assert.equal(play.result.release.tag, "v0.9.0");
  assert.deepEqual(attr(article(html, "outcomes/play.md"), "data-change").map(href), [
    `https://github.com/acme/widget/commit/${C1}`, `https://github.com/acme/widget/commit/${C2}`,
  ]);
});

test("only the required checks' runs name a job's changes", async () => {
  const dir = await fixtureState();
  const store = await FileGraphStore.open(dir);
  await store.recordEvidence({ testNode: "T-1", checkType: "e2e", runAt: at(0.5), passed: true, commit: C9 });
  const status = await statusFromRecords(statusSource(dir), { repository: REPO, requiredChecks: REQ, now: T0 });
  const extra = { number: 18, title: "Not required", url: PR(18), headSha: C9, mergeCommitSha: null, mergedAt: at(0.4).toISOString() };
  for (const pulls of [[], [...PULLS, extra]]) {
    const results = await outcomeResults(resultSource({ pulls }).source, status);
    const play = byFile(results, "outcomes/play.md");
    assert.equal(play.delivered, true);
    const j1 = play.result.changes.find((c: any) => c.job === "J-1");
    assert.ok(!j1.commits.includes(C9));
    assert.ok(!j1.pulls.some((p: any) => p.number === 18));
    assert.notEqual(play.result.release?.tag, "v1.1.0", "a run of a check that is not required does not move the release");
    assert.ok(!renderResults(results).includes(PR(18)));
  }
});

test("with no release since the outcome's last change, the result says so and links none", async () => {
  const { results, html } = await setUp({ releases: [{ tag: "v0.1.0", name: "v0.1.0", url: RELEASE("v0.1.0"), publishedAt: at(9).toISOString() }] });
  const play = byFile(results, "outcomes/play.md");
  assert.equal(play.delivered, true);
  assert.equal(play.result.release, null);
  const a = article(html, "outcomes/play.md");
  assert.deepEqual(attr(a, "data-release"), []);
  assert.match(a, /no release/i);
  assert.deepEqual(attr(a, "data-change").map(href), [PR(11), PR(12)]);
});

test("the preview is shown only for an https Preview: line; an outcome without one has no preview", async () => {
  for (const line of ["", "Preview: javascript:alert(5)", "Preview: http://preview.example.com/", "Preview: https://user:pw@preview.example.com/", "Preview: not a url"]) {
    const outcomes = { ...OUTCOME_FILES, "outcomes/play.md": PLAY_MD.replace(`Preview: ${PREVIEW}`, line) };
    const { results, html } = await setUp({ outcomes });
    const play = byFile(results, "outcomes/play.md");
    assert.equal(play.delivered, true, line);
    assert.equal(play.result.preview, null, line);
    const a = article(html, "outcomes/play.md");
    assert.deepEqual(attr(a, "data-preview"), [], line);
    assert.doesNotMatch(a, /javascript:|user:pw/, line);
    assert.equal(attr(a, "data-change").length, 2, line);
  }
});

test("links that are not GitHub's are not linked, and every value from a repository is escaped", async () => {
  const pulls = PULLS.map((p) => (p.number === 12 ? { ...p, url: "javascript:alert(7)" } : p));
  const releases = [{ tag: "v1.0.0", name: "First <i>release</i>", url: "https://evil.example.com/r", publishedAt: at(3).toISOString() }];
  const { html } = await setUp({ pulls, releases });
  const a = article(html, "outcomes/play.md");
  assert.deepEqual(attr(a, "data-change").map(href), [PR(11)]);
  assert.deepEqual(attr(a, "data-release"), []);
  assert.doesNotMatch(html, /javascript:|evil\.example\.com"/);

  const full = (await setUp()).html;
  assert.doesNotMatch(full, /<img|<script|<b |<b>|<i>|<win>/i, "repository text is escaped");
  assert.match(full, /&#60;img src=x onerror=alert\(1\)&#62;|&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(full, /Play a game &#38; &#60;win&#62;|Play a game &amp; &lt;win&gt;/);
  assert.match(full, /^<section id="results">/);
});

test("pull requests and releases are not read when no outcome is delivered", async () => {
  const outcomes = { ...OUTCOME_FILES, "outcomes/play.md": PLAY_MD.replace("Repository: Acme/Widget", "Repository: acme/other") };
  const { r, results } = await setUp({ outcomes });
  assert.ok(results.outcomes.every((o: any) => !o.delivered));
  assert.ok(!r.reads.includes("pulls"));
  assert.ok(!r.reads.includes("releases"));
  const d = await setUp();
  assert.ok(d.r.reads.includes("pulls") && d.r.reads.includes("releases"));
});

test("a product with no graph.md, or no outcomes in it, shows no outcomes", async () => {
  for (const graph of [undefined, "# Graph\n\n## Jobs\n\n| Job | Title | Requires | Anchors | Status |\n|---|---|---|---|---|\n"]) {
    const dir = await fixtureState();
    const status = await statusFromRecords(statusSource(dir), { repository: REPO, requiredChecks: REQ, now: T0 });
    const r = resultSource();
    const source = { ...r.source, productFile: async (p: string) => (p === "graph.md" ? graph : undefined) };
    const results = await outcomeResults(source, status);
    assert.deepEqual(results.outcomes, []);
    const html = renderResults(results);
    assert.match(html, /^<section id="results">/);
    assert.doesNotMatch(html, /<article/);
  }
});

test("paths taken from graph.md are only prd/ and outcomes/ files", async () => {
  const graph = (await import("./fixture.ts")).GRAPH_MD
    .replace("prd/PRD-001-play.md", "prd/../state/nodes.jsonl")
    .replace("outcomes/elsewhere.md", "outcomes/../graph.md");
  const { r } = await setUp({ graph });
  for (const p of r.reads) assert.ok(p === "graph.md" || p === "pulls" || p === "releases" || /^prd\/[A-Za-z0-9._-]+\.md$/.test(p) || /^outcomes\/[A-Za-z0-9._-]+\.md$/.test(p), p);
  assert.ok(!r.reads.some((p) => p.includes("..")));
});

test("the unavailable section says so", () => {
  const s = resultsUnavailable();
  assert.match(s, /^<section id="results">/);
  assert.match(s, /unavailable/i);
  assert.doesNotMatch(s, /<article/);
});

test("the other outcomes' changes never appear in a delivered outcome", async () => {
  const { html } = await setUp();
  const a = article(html, "outcomes/play.md");
  for (const n of [13, 14, 15]) assert.ok(!a.includes(PR(n)), `#${n}`);
  for (const c of [C3, C6]) assert.ok(!a.includes(c), c);
});
