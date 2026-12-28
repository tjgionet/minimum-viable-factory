// J-211 (ADR-0052 points 1 and 3; kit E2): what a project's records show of a fault becomes a follow-up, by rules
// written as code. Follow-ups are computed from the records each time, never written there, so the same cause is one.
//   src/store/follow-ups.ts
//     FOLLOW_UPS_FROM = "2026-12-27": nothing older makes one.
//     followUps(store) -> { id, rule, cause, title, triggers, evidence: { text, url? }[], at }[], oldest first. id: 32 hex
//       digits of the rule and the cause. triggers: the IDs of the records, or the runs, that made it. rules:
//       "same-failure": two attempts at a job in a row fail the same test, against the same tests of its own. One for each
//          such streak, however long.
//       "run-stopped": a run ended in an error, refused, or at a limit other than the budget. One for each agent and
//          ending; where the record does not say why it was refused, one for each run.
//       "test-was-wrong": a job's own test file was changed before it proved anything, or as shown broken.
//       "no-longer-proven": a commit left delivered jobs unproven. One for the commit, with every job.
//   src/console/answer.ts: a "follow-up" is answered "accept" or "dismiss", with a reason, as one entry of
//     enterprise/follow-ups.json { product, followUp, title, decision, approvedBy, reason, on }; parseFollowUps(text).
//     questionOf(entry): the question an entry of the list asks, with all that its answer needs; front uses it.
//   src/console/mailbox.ts: each follow-up not decided waits for the owner. Rules has followUps?, read from main.
//   src/store/follow-ups-cli.ts, `npm run follow-ups`: the accepted ones, which are work to plan; it writes nothing.
// Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { MemoryGraphStore } from "../../src/store/memory.ts";
import { followUps } from "../../src/store/follow-ups.ts";
import { answerChange, isOneAnswer, parseFollowUps, questionOf, withAnswer, type Question } from "../../src/console/answer.ts";
import { githubRules, readMailbox } from "../../src/console/mailbox.ts";
import { renderMailbox } from "../../src/console/mailbox-page.ts";

const GAME = "acme/game", FACTORY = "acme/factory";
const NOW = new Date("2026-12-28T12:00:00Z");
const OWN = "a".repeat(64);
type Fail = { file: string; title: string };
const T = (title: string, file = "tests/J-5/ball.spec.ts"): Fail => ({ file, title });
const attempt = (job: string, at: string, tests: Fail[], o: { own?: string; pr?: number } = {}) => ({
  id: `attempt-${job}-${at}`, graph: "exploration" as const, kind: "refused-attempt",
  payload: { jobId: job, reason: "check_failed", detail: "check test ended failure", pr: `https://github.com/${GAME}/pull/${o.pr ?? 1}`, at,
    fact: { base: "b".repeat(40), changed: [], diff: "", tests: tests.map((t) => ({ ...t, project: "chromium", message: "" })), unitFiles: [], testsSha256: o.own ?? OWN } },
});
const run = (id: number, role: string, endedBy: "error" | "cap" | "no-progress" | "frontier-empty", at: string, o: Record<string, unknown> = {}) => ({
  runId: `https://github.com/${FACTORY}/actions/runs/${id}/attempts/1#${role}`, startedAt: new Date(at), endedAt: new Date(at), endedBy,
  usage: { calls: 1, tokens: 1, costUsd: 0.1 }, caps: { calls: 50, tokens: 1000, deadline: new Date(at) }, ...o,
});
const testChange = (pr: number, at: string, rules: { path: string; rule: string }[]) => ({
  id: `change-${pr}`, graph: "exploration" as const, kind: "test-change", payload: { pr: `https://github.com/${GAME}/pull/${pr}`, commit: "c".repeat(40), rules: rules.map((r) => ({ ...r, evidence: "why" })), at },
});
async function store(o: { nodes?: any[]; runs?: any[] }) {
  const s = new MemoryGraphStore();
  for (const j of ["J-5", "J-8"]) await s.addNode({ id: j, graph: "prd", kind: "job", title: j });
  for (const x of o.nodes ?? []) await s.addNode(x);
  for (const r of o.runs ?? []) await s.recordRun(r);
  return s;
}
const found = async (o: Parameters<typeof store>[0]) => followUps(await store(o));

const J5_2 = T("a lost ball keeps its speed [J-5#2]"), J5_3 = T("a ball bounces [J-5#3]"), J8_1 = T("speed rises [J-8#1]", "tests/J-8/speed.spec.ts");
// Pong's records of 2026-12-27 and 2026-12-28, in short.
const pong = () => ({
  nodes: [
    testChange(6, "2026-12-27T06:05:58.236Z", [{ path: "tests/J-1/scaffold.test.ts", rule: "own-unproven" }]),
    attempt("J-5", "2026-12-28T02:07:11.329Z", [J5_2, J5_2]),
    testChange(23, "2026-12-28T02:33:57.322Z", [{ path: "tests/J-5/ball.spec.ts", rule: "own-unproven" }]),
    attempt("J-8", "2026-12-28T03:26:37.054Z", [J5_2, J5_3], { pr: 36 }),
    attempt("J-8", "2026-12-28T03:39:58.882Z", [J5_2, J5_3], { pr: 37 }),
    attempt("J-8", "2026-12-28T03:45:28.872Z", [J5_2, J5_3, J8_1], { pr: 38 }),
  ],
  runs: [
    run(52130842344, "reviser", "no-progress", "2026-12-27T15:33:28Z"),
    run(52131049279, "implementation", "no-progress", "2026-12-27T15:36:50Z"),
    run(52217958138, "implementation", "frontier-empty", "2026-12-28T03:36:16Z"),
  ],
});

test("Pong's records make a follow-up of J-8's repeated failure, of J-5's wrong test and of each run that stopped", async () => {
  const f = await found(pong());
  assert.deepEqual(f.map((x) => x.rule), ["test-was-wrong", "run-stopped", "run-stopped", "test-was-wrong", "same-failure"]);
  const same = f.find((x) => x.rule === "same-failure")!;
  assert.match(same.title, /J-8/);
  assert.equal(same.triggers.length, 3, "one for the whole streak");
  assert.deepEqual(same.evidence.map((e) => e.url).filter(Boolean), [36, 37, 38].map((p) => `https://github.com/${GAME}/pull/${p}`));
  const text = same.evidence.map((e) => e.text).join("\n");
  assert.ok(text.includes(J5_2.title) && text.includes(J5_3.title) && !text.includes(J8_1.title), "the tests that failed again, and no other");
  assert.match(f[3]!.title, /tests\/J-5\/ball\.spec\.ts/);
  assert.equal(f[1]!.evidence[0]!.url, `https://github.com/${FACTORY}/actions/runs/52130842344/attempts/1`);
  for (const x of f) assert.match(x.id, /^[0-9a-f]{32}$/);
});

test("the same cause seen again is the same follow-up", async () => {
  const before = await found(pong());
  const more = pong();
  more.nodes.push(attempt("J-8", "2026-12-28T11:12:00.000Z", [J5_2], { pr: 39 }));
  const after = await found(more);
  assert.deepEqual(after.map((x) => x.id), before.map((x) => x.id));
  assert.equal(after.at(-1)!.triggers.length, 4);

  const error = (id: number, at: string, text: string) => run(id, "tests", "error", at, { error: text });
  const twice = await found({ runs: [error(1, "2026-12-28T01:00:00Z", "GitHub answered 502 for run 71"), error(2, "2026-12-28T02:00:00Z", "GitHub answered 502 for run 72"), error(3, "2026-12-28T03:00:00Z", "the reply is not JSON")] });
  assert.deepEqual(twice.map((x) => x.triggers.length), [2, 1], "numbers that change are not another cause");

  const regression = (job: string, commit: string) => ({ id: `r-${job}-${commit[0]}`, graph: "exploration" as const, kind: "regression-finding", payload: { job, commit, runLink: `https://github.com/${GAME}/actions/runs/9`, failing: [`tests/${job}/a.spec.ts`] } });
  const broken = await found({ nodes: [regression("J-5", "d".repeat(40)), regression("J-8", "d".repeat(40)), regression("J-5", "e".repeat(40))] });
  assert.deepEqual(broken.map((x) => [x.rule, x.triggers.length]), [["no-longer-proven", 2], ["no-longer-proven", 1]]);
  assert.match(broken[0]!.title, /J-5, J-8/);
});

test("records that match no rule make none", async () => {
  const none: [string, Parameters<typeof store>[0]][] = [
    ["nothing", {}],
    ["one refusal", { nodes: [attempt("J-5", "2026-12-28T01:00:00Z", [J5_2])] }],
    ["another test each time", { nodes: [attempt("J-5", "2026-12-28T01:00:00Z", [J5_2]), attempt("J-5", "2026-12-28T02:00:00Z", [J5_3])] }],
    ["another job's failure", { nodes: [attempt("J-5", "2026-12-28T01:00:00Z", [J5_2]), attempt("J-8", "2026-12-28T02:00:00Z", [J5_2])] }],
    ["the job's tests changed between", { nodes: [attempt("J-5", "2026-12-28T01:00:00Z", [J5_2]), attempt("J-5", "2026-12-28T02:00:00Z", [J5_2], { own: "f".repeat(64) })] }],
    ["a finished run, and one the budget stopped", { runs: [run(1, "tests", "frontier-empty", "2026-12-28T01:00:00Z"), run(2, "tests", "cap", "2026-12-28T02:00:00Z", { cap: "budget", needsUsd: 1 })] }],
    ["a test the owner's outcome changes", { nodes: [testChange(3, "2026-12-28T01:00:00Z", [{ path: "tests/J-5/ball.spec.ts", rule: "named-by-outcome" }])] }],
    ["anything older", { nodes: [testChange(3, "2026-12-26T23:59:59Z", [{ path: "tests/J-5/ball.spec.ts", rule: "own-unproven" }])], runs: [run(1, "tests", "error", "2026-12-26T01:00:00Z", { error: "x" })] }],
  ];
  for (const [name, o] of none) assert.deepEqual(await found(o), [], name);

  const old = await store({ nodes: [
    { id: "tests/J-5/a.spec.ts", graph: "exploration", kind: "test" },
    { id: "r", graph: "exploration", kind: "regression-finding", payload: { job: "J-5", commit: "d".repeat(40), failing: ["tests/J-5/a.spec.ts"] } },
  ] });
  await old.recordEvidence({ testNode: "tests/J-5/a.spec.ts", checkType: "integration", runAt: new Date("2026-12-22T01:00:00Z"), passed: false, commit: "d".repeat(40) });
  assert.deepEqual(await followUps(old), [], "a job broken before then, by the failing run at its commit");
});

const MAIN: Record<string, string> = {
  "graph.md": "# Graph\n\n## Outcomes\n\n| ID | Outcome | Factory outcome |\n|---|---|---|\n| [PRD-001](prd/PRD-001-game.md) | Game | outcomes/game.md |\n\n## Jobs\n\n| Job | Title | Requires | Anchors | Status |\n|---|---|---|---|---|\n| J-5 | Ball | | `src/` | open |\n| J-8 | Speed | J-5 | `src/` | open |\n",
  "prd/PRD-001-game.md": "# PRD-001\n\n## Jobs\n\n### J-5 Ball\n- It moves.\n\n### J-8 Speed\n- It rises.\n",
};
const question: Question = { id: "1".repeat(32), kind: "follow-up", project: GAME, subject: "2".repeat(32), title: "J-8 fails the same test again" };
const change = (answer: string, reason = "It cost three tries") => answerChange(question, { answer, reason }, NOW);
const file = (...v: unknown[]) => JSON.stringify(v, null, 2) + "\n";

test("a follow-up is accepted or dismissed by the owner, as one entry of one file", () => {
  for (const decision of ["accept", "dismiss"]) {
    const c = change(decision);
    assert.ok(c.ok);
    assert.equal(c.path, "enterprise/follow-ups.json");
    assert.deepEqual(c.entry, { product: GAME, followUp: "2".repeat(32), title: question.title, decision, approvedBy: "owner", reason: "It cost three tries", on: "2026-12-28" });
    const after = withAnswer(undefined, c, NOW)!;
    assert.equal(after, file(c.entry));
    assert.deepEqual(parseFollowUps(after), [c.entry]);
    assert.equal(withAnswer(after, change(decision === "accept" ? "dismiss" : "accept") as any, NOW), undefined, "it is decided once");
    const one = (before: string | undefined, text: string) => isOneAnswer("follow-ups", before, text, { factoryRepository: FACTORY, owners: new Map(), now: NOW });
    assert.ok(one(undefined, after));
    assert.ok(!one(undefined, file(c.entry, { ...c.entry, followUp: "3".repeat(32) })), "two entries");
    assert.ok(!one(undefined, file({ ...c.entry, decision: "build" })), "another decision");
    assert.ok(!one(undefined, file({ ...c.entry, product: FACTORY })), "not a project");
  }
  assert.equal(change("accept", " ").ok, false, "a reason is needed");
  assert.equal(change("send-back").ok, false);
  assert.throws(() => parseFollowUps(file({ product: GAME })));
});

test("the owner's list shows each follow-up not yet decided, with its evidence and the two answers", async () => {
  const s = await store(pong());
  const first = (await followUps(s)).find((f) => f.rule === "test-was-wrong");
  const texts: Record<string, string> = { "nodes.jsonl": pong().nodes.map((node) => JSON.stringify({ op: "node", node: { status: "open", ...node } })).join("\n") + "\n" };
  const decided = { product: GAME, followUp: first!.id, title: "t", decision: "dismiss" as const, approvedBy: "owner", reason: "r", on: "2026-12-28" };
  const box = (followUps?: any[]) => readMailbox({
    list: async () => [GAME], budgets: async () => [{ product: GAME, monthlyUsd: 10, from: "2026-12", approvedBy: "owner", reason: "r", on: "2026-12-01" }],
    rules: async () => ({ mandates: [], owners: new Map(), waivers: [], ...(followUps ? { followUps } : {}) }),
    open: () => ({ status: { stateFile: async (f: string) => texts[f] ?? "", actionsRuns: async () => [], productFile: async (f: string) => MAIN[f], hasTests: async () => false } }),
    failed: (e) => { throw e; },
  }, NOW);
  const all = (await box()).entries.filter((e) => e.kind === "follow-up");
  assert.equal(all.length, 3);
  assert.deepEqual(all[0]!.answers, ["accept", "dismiss"]);
  assert.ok(all.every((e) => e.evidence.length > 0 && e.project === GAME));
  for (const e of all) {
    const c = answerChange(questionOf(e), { answer: "accept", reason: "r" }, NOW);
    assert.ok(c.ok, "an entry of the list can be answered as it is");
    assert.deepEqual([(c.entry as any).followUp, (c.entry as any).title], [e.subject, e.title]);
  }
  assert.match(readFileSync(new URL("../../src/console/front.ts", import.meta.url), "utf8"), /questionOf\(entry\)/);
  const left = (await box([decided])).entries.filter((e) => e.kind === "follow-up");
  assert.deepEqual(left.map((e) => e.subject), all.slice(1).map((e) => e.subject));
  const page = renderMailbox({ entries: all, unread: [] });
  assert.match(page, /data-answer="accept"/);
  assert.match(page, /data-answer="dismiss"/);
});

test("the owner's decisions are read from main, and accepted ones are listed as work to plan", async () => {
  const entry = (change("accept") as any).entry;
  const files: Record<string, string> = { "enterprise/follow-ups.json": file(entry) };
  const rules = githubRules({ factoryRepository: FACTORY, fetch: async (url: string) => {
    const path = url.split("/main/")[1];
    return path === undefined
      ? { ok: true, json: async () => ({ truncated: false, tree: Object.keys(files).map((p) => ({ path: p, sha: "s" })) }) }
      : { ok: true, text: async () => files[path] };
  } });
  assert.deepEqual((await rules()).followUps, [entry]);
  const pkg = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8"));
  assert.equal(pkg.scripts["follow-ups"], "node src/store/follow-ups-cli.ts");
});
