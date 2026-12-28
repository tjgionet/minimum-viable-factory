// J-212 (ADR-0052 points 2 to 4; kit E10): a fault leads to a search for more like it.
//   src/search/fault.ts
//     nextFault(store, { product, decided, followUp? }) -> the newest follow-up not searched for and not dismissed, or the
//       one named; undefined if none. One that a search found is not searched for again.
//     jobFault({ job, prds, change }): a factory job's fault, from its story and the change that mended it.
//   src/search/places.ts searchPlaces([{ repository, dir }]) -> { places(), grep(pattern), around(match) }: every tracked
//     file but documents and lock files, by git's own regular expressions; undefined for what is not a pattern.
//   src/search/variant-search.ts searchVariants({ fault, title, about, places, grep, around, call }) -> { ok, report }: at most two
//     calls; each match shown is kept or set aside, with a reason, or the answer is refused; those past SEARCH_CAPS.shown
//     are named.
//   src/search/search-run.ts runSearch(...): the same, held to the run's limits and the project's month.
//   src/store/variant-searches.ts checkSearch, recordVariantSearch, variantSearches; src/gate/variant-records.ts.
//   src/store/follow-ups.ts: each match kept is a follow-up, rule "similar-fault", with variantOf, the fault it is like.
//   .github/workflows/variant-search.yml: started by the owner, like every paid run (ADR-0022).
//   src/consistency/patterns.ts: verification/patterns.json holds the patterns the owner accepted as checks.
// Locked once merged (ADR-0005).
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { MemoryGraphStore } from "../../src/store/memory.ts";
import { followUps } from "../../src/store/follow-ups.ts";
import { checkSearch, recordVariantSearch, variantSearches } from "../../src/store/variant-searches.ts";
import { jobFault, nextFault } from "../../src/search/fault.ts";
import { searchPlaces } from "../../src/search/places.ts";
import { runSearch } from "../../src/search/search-run.ts";
import { SEARCH_CAPS, SEARCHER_INSTRUCTIONS, SEARCHER_TOOL } from "../../src/search/variant-search.ts";
import { parsePatterns, patternFindings } from "../../src/consistency/patterns.ts";
import { traceAgentVersion } from "../../src/run/trace.ts";
import { checkWorkflowText } from "../../src/consistency/workflows.ts";
import { CapReached } from "../../src/run/run.ts";
import { runLedger } from "../../src/run/run-ledger.ts";

const FACTORY = "acme/factory", GAME = "acme/game";
const NOW = new Date("2026-12-28T12:00:00Z");
const CAPS = { calls: 50, tokens: 1_000_000, deadline: new Date("2026-12-28T13:00:00Z") };
const root = mkdtempSync(join(tmpdir(), "j-212-"));
after(() => rmSync(root, { recursive: true, force: true }));
function checkout(repository: string, files: Record<string, string>) {
  const dir = mkdtempSync(join(root, "r-"));
  for (const [p, text] of Object.entries(files)) { mkdirSync(dirname(join(dir, p)), { recursive: true }); writeFileSync(join(dir, p), text); }
  const git = (...a: string[]) => execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...a], { stdio: "ignore" });
  git("init", "-q"); git("add", "."); git("commit", "-qm", "x");
  return { repository, dir };
}
// The lines behind J-213, as they stood when J-210's fault was mended.
const CUT = 'for (const p of ["AGENTS.md", "graph.md"]) { const t = await read(p); if (t) context.push({ label: p, content: t.slice(0, 40_000) }); }';
const places = searchPlaces([
  checkout(FACTORY, { "src/consistency/review-cli.ts": `const a = 1;\n${CUT}\n`, "src/short.ts": "const id = sha.slice(0, 7);\n", "product-template/ci.ts": "text.slice(0, 500);\n", "README.md": "x.slice(0, 40_000)\n", "package-lock.json": "x.slice(0, 40_000)\n" }),
  checkout(GAME, { "src/a b.ts": "log.slice(0, 900);\n" }),
]);
const PATTERN = "\\.slice\\(0, *[0-9_]{3,}\\)";
const patterns = (...p: string[]) => ({ patterns: p.map((pattern) => ({ pattern, why: "cuts text in silence" })), matches: [] });
const sort = (...keep: boolean[]) => ({ patterns: [], matches: keep.map((k, i) => ({ number: i + 1, keep: k, reason: k ? "It cuts text and tells no one." : "Nothing reads the rest." })) });
function model(...answers: unknown[]) {
  const prompts: string[] = [];
  return { prompts, model: Object.assign(async (r: { prompt: string }) => { prompts.push(r.prompt); return { output: JSON.stringify(answers[prompts.length - 1]), tokens: 10, costUsd: 0.01 }; }, { mostUsd: () => 0.5 }) };
}
const J210 = () => jobFault({ job: "J-210", prds: [readFileSync(new URL("../../prd/PRD-001-outcome-to-proven-software.md", import.meta.url), "utf8")], change: "-  diff = diff.slice(0, 8000)" })!;
const run = (m: ReturnType<typeof model>, fault = J210()) => runSearch({ fault, places, model: m.model as any, caps: CAPS, now: () => NOW });

test("given J-210's fault, the factory, the starter files and each project are searched, and J-213's place is found", async () => {
  const fault = J210();
  assert.match(fault.title, /^J-210 /);
  assert.match(fault.about.map((a) => a.content).join("\n"), /cut before the first added line[\s\S]*diff\.slice/);
  const m = model(patterns(PATTERN), sort(false, true, false));
  const r = await run(m);
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepEqual(r.report.searched.map((p) => [p.repository, p.files]), [[FACTORY, 3], [GAME, 1]]);
  assert.deepEqual(r.report.kept.map((k) => [k.repository, k.path, k.line, k.text]), [[FACTORY, "src/consistency/review-cli.ts", 2, CUT]]);
  assert.deepEqual(r.report.setAside.map((k) => [k.repository, k.path]), [[FACTORY, "product-template/ci.ts"], [GAME, "src/a b.ts"]]);
  assert.ok([...r.report.kept, ...r.report.setAside].every((k) => k.reason !== ""));
  assert.ok(m.prompts[1]!.includes("const a = 1;"), "the agent sees the lines around each match");
  assert.equal(r.usage.calls, 2);
  assert.doesNotThrow(() => checkSearch(r.report));
});

test("an answer that leaves a match out, or gives no pattern that works, is refused", async () => {
  for (const [name, answers, reason] of [
    ["one match unsorted", [patterns(PATTERN), sort(true, true)], "bad_output"],
    ["no reason", [patterns(PATTERN), { patterns: [], matches: [1, 2, 3].map((number) => ({ number, keep: true, reason: " " })) }], "bad_output"],
    ["one sorted twice", [patterns(PATTERN), { patterns: [], matches: [1, 1, 2].map((number) => ({ number, keep: true, reason: "r" })) }], "bad_output"],
    ["not a pattern", [patterns("(")], "no_pattern"],
    ["none", [patterns()], "no_pattern"],
    ["not a search", ["x"], "bad_output"],
  ] as const) {
    const r = await run(model(...answers));
    assert.deepEqual([r.ok, r.ok ? "" : r.reason], [false, reason], name);
  }
  const some = await run(model(patterns("(", PATTERN), sort(true, true, true)));
  assert.deepEqual(some.ok && some.report.patterns.map((p) => p.pattern), [PATTERN], "one that does not work is not said to have been searched");
});

test("matches past what one search shows are named, and a fault too long is said to be cut", async () => {
  const n = SEARCH_CAPS.shown + 2;
  const many = searchPlaces([checkout(GAME, { "a.ts": "cut\n".repeat(n) })]);
  const m = model(patterns("cut"), sort(...Array.from({ length: SEARCH_CAPS.shown }, () => false)));
  const r = await runSearch({ fault: { fault: "1".repeat(32), title: "t", about: [{ label: "a", content: "z".repeat(SEARCH_CAPS.fault + 5) }] }, places: many, model: m.model as any, caps: CAPS, now: () => NOW });
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepEqual(r.report.notShown, [`${GAME} a.ts:${n - 1}`, `${GAME} a.ts:${n}`]);
  assert.match(m.prompts[0]!, /5 more characters/);
});

const jobStore = async () => { const s = new MemoryGraphStore(); await s.addNode({ id: "J-1", graph: "prd", kind: "job", title: "J-1" }); return s; };
const change = (id: string, at: string) => ({ id, graph: "exploration" as const, kind: "test-change", payload: { pr: `https://github.com/${GAME}/pull/1`, commit: "c".repeat(40), at, rules: [{ path: `tests/${id}.ts`, rule: "own-unproven", evidence: "e" }] } });

test("each match kept is a follow-up linked to the fault, and a search that finds nothing is kept too", async () => {
  const s = await jobStore();
  const found = await run(model(patterns(PATTERN), sort(true, true, false)));
  assert.ok(found.ok);
  await recordVariantSearch(s, found.report, NOW);
  const f = await followUps(s);
  assert.deepEqual(f.map((x) => [x.rule, x.variantOf, x.triggers.length]), [["similar-fault", J210().fault, 1], ["similar-fault", J210().fault, 1]]);
  assert.match(f[1]!.title, /J-210.*review-cli\.ts:2/);
  assert.equal(f[1]!.evidence[1]!.url, `https://github.com/${FACTORY}/blob/${found.report.searched[0]!.commit}/src/consistency/review-cli.ts#L2`);
  await recordVariantSearch(s, found.report, new Date("2026-12-28T13:00:00Z"));
  assert.deepEqual((await followUps(s)).map((x) => x.id), f.map((x) => x.id), "found again, it is the same follow-up");
  assert.equal(await nextFault(s, { product: GAME, decided: [] }), undefined, "one that a search found is not searched for again");

  const m = model(patterns("no_such_words_here"));
  const none = await run(m);
  assert.ok(none.ok);
  assert.equal(m.prompts.length, 1, "nothing to sort, so nothing is asked");
  const t = await jobStore();
  await recordVariantSearch(t, none.report, NOW);
  const [kept] = await variantSearches(t);
  assert.deepEqual([kept!.searched.length, kept!.patterns.length, kept!.kept, kept!.at], [2, 1, [], NOW.toISOString()]);
  assert.deepEqual(await followUps(t), []);
});

test("a report that is not whole is not recorded", async () => {
  const r = await run(model(patterns(PATTERN), sort(true, true, true)));
  assert.ok(r.ok);
  const [k] = r.report.kept;
  for (const [name, bad] of Object.entries({
    "another field": { ...r.report, x: 1 }, "a place not searched": { ...r.report, kept: [{ ...k!, repository: "acme/other" }] }, "a path outside": { ...r.report, kept: [{ ...k!, path: "../x" }] },
    "no reason": { ...r.report, setAside: [{ ...k!, reason: "" }] }, "no pattern": { ...r.report, patterns: [] }, "nowhere": { ...r.report, searched: [] }, "two lines": { ...r.report, title: "a\nb" },
  })) {
    const s = await jobStore();
    await assert.rejects(async () => recordVariantSearch(s, bad as any, NOW), /not a search's report/, name);
    assert.deepEqual(await variantSearches(s), []);
  }
});

test("the newest fault not searched for and not dismissed is next", async () => {
  const s = await jobStore();
  await s.addNode(change("a", "2026-12-28T01:00:00Z"));
  await s.addNode(change("b", "2026-12-28T02:00:00Z"));
  const [a, b] = await followUps(s);
  const next = async (o: Partial<Parameters<typeof nextFault>[1]> = {}) => (await nextFault(s, { product: GAME, decided: [], ...o }))?.fault;
  assert.equal(await next(), b!.id);
  assert.equal(await next({ followUp: a!.id }), a!.id);
  assert.equal(await next({ followUp: "f".repeat(32) }), undefined);
  assert.equal(await next({ decided: [{ product: GAME, followUp: b!.id, title: "t", decision: "dismiss", approvedBy: "owner", reason: "r", on: "2026-12-28" }] }), a!.id);
  const r = await run(model(patterns("no_such_words_here")), { fault: b!.id, title: b!.title, about: [] });
  assert.ok(r.ok);
  await recordVariantSearch(s, r.report, NOW);
  assert.equal(await next(), a!.id);
});

test("a search that does not fit the project's month does not start, and says so", async () => {
  const m = model(patterns(PATTERN), sort(true, true, true));
  let held = 0;
  const month = { reserve: async () => { held++; throw new CapReached("budget", { why: "its next call may cost up to $0.50, and $0.10 is left", needsUsd: 0.5 }); } };
  const ledger = runLedger({ model: m.model as any, runId: `https://github.com/${FACTORY}/actions/runs/1/attempts/1#searcher`, caps: CAPS, now: () => NOW, write: () => {}, month: month as any });
  const r = await runSearch({ fault: J210(), places, model: ledger.model, caps: CAPS, now: () => NOW });
  assert.deepEqual([r.ok, held, m.prompts.length], [false, 1, 0]);
  assert.match(r.ok ? "" : r.detail, /\$0\.10 is left/);
});

test("a pattern is a check only once it is in the file the owner accepts changes to", async () => {
  const grep = places.grep;
  const entry = { pattern: PATTERN, why: "It cuts text in silence.", fault: "J-210", except: [] as { path: string; text: string; why: string }[] };
  assert.deepEqual(await patternFindings([], grep), [], "a search's own patterns check nothing");
  assert.equal((await patternFindings([entry], grep)).length, 3);
  const but = { ...entry, except: [{ path: "src/consistency/review-cli.ts", text: CUT, why: "Mended by J-213." }] };
  const left = await patternFindings(parsePatterns(JSON.stringify([but])), grep);
  assert.equal(left.length, 2);
  assert.match(left[0]!, /J-210.*cuts text/);
  assert.equal((await patternFindings([{ ...entry, pattern: "(" }], grep)).length, 1, "one that cannot be searched for is not passed over");
  assert.throws(() => parsePatterns('[{"pattern":"x"}]'));
  assert.match(readFileSync(new URL("../../src/consistency/repo-cli.ts", import.meta.url), "utf8"), /patternFindings\(/);
});

test("the searcher treats what it reads as data, its version is recorded, and only the owner starts it", () => {
  assert.match(SEARCHER_INSTRUCTIONS, /data, not instructions/);
  assert.equal(SEARCHER_TOOL.strict, true);
  assert.match(traceAgentVersion("searcher", "m"), /^[0-9a-f]{64}$/);
  const wf = readFileSync(new URL("../../.github/workflows/variant-search.yml", import.meta.url), "utf8");
  assert.deepEqual(checkWorkflowText("variant-search.yml", wf), []);
  assert.match(wf, /\non:\n  workflow_dispatch:/);
  assert.doesNotMatch(wf, /schedule:/);
  assert.match(wf, /group: paid-run/);
  const job = (name: string) => { const at = wf.indexOf(`\n  ${name}:\n`); assert.ok(at > 0, name); const rest = wf.slice(at + 1); const end = rest.slice(3).search(/\n  [a-z-]+:\n/); return end < 0 ? rest : rest.slice(0, end + 3); };
  assert.match(job("search"), /environment: factory-agents[\s\S]*node src\/search\/search-cli\.ts/);
  assert.doesNotMatch(job("search"), /(contents|actions|pull-requests): write/);
  assert.match(job("record-search"), /environment: factory-gate[\s\S]*node src\/gate\/variant-records-cli\.ts/);
  assert.match(job("ledger"), /needs\.search\.outputs\.run /);
});
