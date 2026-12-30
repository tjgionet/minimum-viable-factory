// J-253 (ADR-0056, ADR-0050, ADR-0029): the operator looks as soon as a second try fails the same test. Tests that no correct code could
// pass cost Pong's paid tries until a person read them: J-23's code failed one five times (tjgionet/pong#96), and J-5's test
// contradicted its own rule (tjgionet/pong#23).
//   src/store/same-test.ts   sameTests(store, job) -> { job, test, cause, tries }[]; heldByTest(store, job)
//   src/build-job/job-patch.ts  isTestPath(path)
//   src/operator/stuck.ts    stuckWork: one cause for each such test of a job still tried, with { test: { file, title } }
//   src/operator/operate.ts  operate({ …, testText }): found.lines holds the test's own lines, only when code finds them in it; quoted()
//   src/reviewer/waiting.ts  a job so held waits as "test-in-question", with the cause as its ID
// No network and no model. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isTestPath } from "../../src/build-job/job-patch.ts";
import { readMailbox } from "../../src/console/mailbox.ts";
import { frontierJobs } from "../../src/coordinator/frontier.ts";
import { operatorMonth } from "../../src/operator/budget.ts";
import { operate, OPERATOR_INSTRUCTIONS, quoted, REPORT_TOOL } from "../../src/operator/operate.ts";
import { stuckWork, type Stuck } from "../../src/operator/stuck.ts";
import { sendBack } from "../../src/reviewer/rounds.ts";
import { openFindings, waitingJobs } from "../../src/reviewer/waiting.ts";
import { recordRefusedAttempt } from "../../src/store/attempts.ts";
import { MemoryGraphStore } from "../../src/store/memory.ts";
import { checkOperatorReport, recordOperatorReport, type OperatorReport } from "../../src/store/operator-reports.ts";
import { heldByTest, sameTests } from "../../src/store/same-test.ts";

const NOW = new Date("2026-12-30T12:00:00Z"), at = (minute: number) => new Date(Date.UTC(2026, 11, 30, 10, minute));
const GAME = "acme/game", FILE = "tests/J-1/deal.spec.ts", DEALT = "[J-1#1] a card is dealt", COUNTED = "[J-1#2] the cards are counted";
const LINES = "expect(await deck.count()).toBe(53);", TEXT = `test("a card is dealt", async () => {\n  expect(await deck.count())\n    .toBe(53);\n});\n`;
type Store = MemoryGraphStore;
async function store() {
  const s = new MemoryGraphStore();
  await s.addNode({ id: "J-1", graph: "prd", kind: "job", title: "Deal the cards" });
  return s;
}
const refuse = (s: Store, minute: number, titles: readonly string[], o: { own?: string; unitFiles?: string[]; stage?: "tests" } = {}) => recordRefusedAttempt(s, {
  job: "J-1", reason: "check_failed", detail: "check test ended failure", pr: `https://github.com/${GAME}/pull/${minute}`, at: at(minute), stage: o.stage,
  fact: { base: "b".repeat(40), changed: ["src/deal.ts"], diff: "", unitFiles: o.unitFiles ?? [], testsSha256: (o.own ?? "a").repeat(64), tests: titles.map((title) => ({ file: FILE, title, project: "phone", message: "53 is not 52" })) },
});
const stuckIn = (s: Store) => stuckWork({ store: s, tested: async () => false, now: NOW });
const free = (s: Store) => frontierJobs(s, ["integration", "type_check"], NOW);
const report = (cause: string, found: Partial<NonNullable<OperatorReport["found"]>> = {}): OperatorReport => ({ cause, title: "J-1", read: [], found: { why: "The deck has 52 cards.", proposal: "Count 52.", place: "tests", words: "Mend the test: count 52 cards.", touches: [], lines: LINES, ...found } });

test("[J-253#1] two tries in a row that fail the same test bring one look; two that fail different tests, or a changed test, bring none", async () => {
  const s = await store();
  await refuse(s, 1, [DEALT]);
  assert.deepEqual(await stuckIn(s), [], "one try is no pattern");
  await refuse(s, 2, [DEALT, COUNTED]);
  const [w, ...more] = await stuckIn(s);
  assert.equal(more.length, 0);
  assert.deepEqual([w!.jobs, w!.test, w!.facts.length], [["J-1"], { file: FILE, title: DEALT }, 2]);
  assert.match(w!.title, /J-1 failed the same test twice in a row: Deal the cards/);
  assert.match(w!.facts[1]!, /a card is dealt.*acme\/game\/pull\/2/);
  await recordOperatorReport(s, { cause: w!.cause, title: "J-1", read: [], missing: "the log" }, at(3));
  await refuse(s, 4, [DEALT, COUNTED]);
  assert.deepEqual((await stuckIn(s)).map((x) => x.cause), [w!.cause], "a third try that fails it too is the same cause, looked at once; so is what failed beside it");
  await refuse(s, 5, ["[J-1#3] the last card"]);
  await refuse(s, 6, ["[J-1#3] the last card"]);
  assert.equal((await sameTests(s, "J-1")).length, 2, "another test is another cause");

  for (const [first, second] of [[[DEALT], [COUNTED]], [[DEALT], []]] as const) {
    const d = await store();
    await refuse(d, 1, first); await refuse(d, 2, second);
    assert.deepEqual(await stuckIn(d), []);
  }
  const gap = await store();
  await refuse(gap, 1, [DEALT]); await refuse(gap, 2, [COUNTED]); await refuse(gap, 3, [DEALT]);
  assert.deepEqual(await stuckIn(gap), [], "not one after the other");
  const mended = await store();
  await refuse(mended, 1, [DEALT]); await refuse(mended, 2, [DEALT], { own: "c" });
  assert.deepEqual(await stuckIn(mended), [], "the job's own tests changed between them");
  const written = await store();
  await refuse(written, 1, [DEALT], { stage: "tests" }); await refuse(written, 2, [DEALT], { stage: "tests" });
  assert.deepEqual(await stuckIn(written), [], "its tests were refused, not its code");
  const unit = await store();
  await refuse(unit, 1, [], { unitFiles: ["tests/J-1/deal.test.ts"] }); await refuse(unit, 2, [], { unitFiles: ["tests/J-1/deal.test.ts"] });
  assert.equal((await stuckIn(unit))[0]!.test!.file, "tests/J-1/deal.test.ts", "a unit test counts too");
});

test("[J-253#2] once its tries are used, the job is one cause, not two", async () => {
  const s = await store();
  for (let n = 1; n <= 6; n++) await refuse(s, n, [DEALT]);
  const all = await stuckIn(s);
  assert.equal(all.length, 1);
  assert.match(all[0]!.title, /refused as often as it may be/);
});

test("[J-253#3] a finding that the test is wrong holds the job and asks the owner; any other finding holds nothing", async () => {
  const s = await store();
  await refuse(s, 1, [DEALT]); await refuse(s, 2, [DEALT]);
  const cause = (await stuckIn(s))[0]!.cause;
  for (const other of [report(cause, { place: "code" }), report(cause, { place: "owner" }), { cause, title: "J-1", read: [], missing: "the log" }, report("b".repeat(32))]) {
    const o = await store();
    await refuse(o, 1, [DEALT]); await refuse(o, 2, [DEALT]);
    await recordOperatorReport(o, other, at(3));
    assert.deepEqual([await free(o), await heldByTest(o, "J-1")], [["J-1"], undefined], JSON.stringify(other));
  }
  const unshown = await store();
  await refuse(unshown, 1, [DEALT]); await refuse(unshown, 2, [DEALT]);
  const { lines: _, ...found } = report(cause).found!;
  await recordOperatorReport(unshown, { ...report(cause), found }, at(3));
  assert.deepEqual(await free(unshown), ["J-1"], "said, with no line that shows it");

  assert.deepEqual(await free(s), ["J-1"]);
  await recordOperatorReport(s, report(cause), at(3));
  assert.deepEqual(await free(s), [], "it is not tried again");
  const [w] = await waitingJobs(s, ["J-1"], async () => false);
  assert.deepEqual([w!.why, w!.id], ["test-in-question", cause]);
  assert.deepEqual((await stuckIn(s)).map((x) => x.cause), [cause], "it is not looked at again for waiting");
  assert.deepEqual((await openFindings(s, ["J-1"], async () => false)).map((f) => f.kind), ["attempts"]);

  const sent = await sendBack(s, "J-1", { by: "acme", reason: "The deck has a joker: the test is right.", at: at(4) }, { owner: "acme" });
  assert.ok(sent.ok, JSON.stringify(sent));
  assert.deepEqual([await free(s), await waitingJobs(s, ["J-1"], async () => false)], [["J-1"], []], "the owner answered");
  await refuse(s, 5, [DEALT]); await refuse(s, 6, [DEALT]);
  assert.deepEqual(await free(s), ["J-1"], "and the same finding does not hold it again");
  assert.equal((await stuckIn(s))[0]!.cause, cause, "nor is the same test looked at twice");
});

test("[J-253#4] the owner is shown the finding as a question, and the operator's words as the answer made ready", async () => {
  const s = await store();
  await refuse(s, 1, [DEALT]); await refuse(s, 2, [DEALT]);
  await recordOperatorReport(s, report((await stuckIn(s))[0]!.cause), at(3));
  const nodes = (await s.listNodes({ graph: "exploration" })).map((node) => JSON.stringify({ op: "node", node }) + "\n").join("");
  const main: Record<string, string> = {
    "graph.md": "# Graph\n\n## Outcomes\n\n| ID | Outcome | Factory outcome |\n|---|---|---|\n| [PRD-001](prd/PRD-001-play.md) | Play | outcomes/play.md |\n\n## Jobs\n\n| Job | Title | Requires | Anchors | Status |\n|---|---|---|---|---|\n| J-1 | Deal the cards | | `src/` | open |\n",
    "prd/PRD-001-play.md": "# PRD-001: Play\n\nOutcome: outcomes/play.md in acme/factory, approved by the owner.\nPersonas: a player\n\n## Done when\n- Cards are dealt\n\n## Criteria\n- PRD-001-C1 Seven cards are dealt [serves 1]\n",
    "jobs/J-1.md": "### J-1 Deal the cards\nRequires: none. Anchors: `src/`.\nPursues: PRD-001-C1.\n",
  };
  const m = await readMailbox({
    list: async () => [GAME], budgets: async () => [{ product: GAME, monthlyUsd: 10, from: "2026-12", approvedBy: "owner", reason: "r", on: "2026-12-01" }], rules: async () => ({ mandates: [], owners: new Map(), waivers: [] }),
    open: () => ({ status: { stateFile: async (f: string) => (f === "nodes.jsonl" ? nodes : ""), actionsRuns: async () => [], productFile: async (f: string) => main[f], hasTests: async () => false } as any }), failed: (e) => { throw e; },
  }, NOW);
  const of = m.entries.filter((e) => e.subject === "J-1");
  assert.equal(of.length, 1);
  assert.match(of[0]!.blocked, /its test is wrong.*until you send it back/);
  assert.deepEqual(of[0]!.evidence[0], { text: "Why: The deck has 52 cards.", by: "ai" });
  assert.equal(m.together![0]!.findings[0]!.suggested, "Mend the test: count 52 cards.");
});

const STUCK: Stuck = { cause: "a".repeat(32), title: "J-1 failed the same test twice in a row", jobs: ["J-1"], facts: [`failed ${FILE}: ${DEALT}`], roles: [], test: { file: FILE, title: DEALT } };
const CAPS = { calls: 5, tokens: 1_000_000, deadline: new Date("2026-12-30T13:00:00Z") };
async function ask(lines: unknown, o: { stuck?: Stuck; testText?: string } = { testText: TEXT }) {
  const prompts: string[] = [];
  const model = async (r: any) => { prompts.push(r.prompt); return { output: "", calls: [{ id: "1", name: "report", input: { why: "w", proposal: "p", place: "tests", words: "x", touches: [], cannot_tell: false, missing: "", lines } }], tokens: 1, costUsd: 0.01 }; };
  const r = await operate({ stuck: o.stuck ?? STUCK, testText: o.testText, about: [], sight: { file: async () => undefined, search: async () => undefined, run: async () => undefined }, model: model as any, caps: CAPS, now: () => NOW });
  return { found: r.report!.found!, prompt: prompts[0]! };
}

test("[J-253#5] it is asked first whether the test is wrong, is shown the test, and only the test's own lines count", async () => {
  const shown = await ask("expect(await deck.count()) .toBe(53);");
  assert.equal(shown.found.lines, "expect(await deck.count()) .toBe(53);", "however its lines are broken");
  assert.ok(shown.prompt.includes(TEXT.trim()));
  assert.ok(shown.prompt.includes(DEALT) && shown.prompt.includes(FILE));
  for (const lines of ["expect(cards).toBe(99); // not in it", "", "});", undefined, 7]) assert.equal((await ask(lines)).found.lines, undefined, String(lines));
  assert.equal((await ask(LINES, {})).found.lines, undefined, "a test that could not be read shows nothing");
  assert.equal(quoted("expect(await deck.count())", TEXT), "expect(await deck.count())");
  const { test: _, ...other } = STUCK;
  assert.equal((await ask("expect(await deck.count())", { stuck: other, testText: TEXT })).found.lines, undefined, "asked of other work, it is no such finding");
  assert.match(OPERATOR_INSTRUCTIONS, /a test that two tries in a row failed\. Answer one question about it first/);
  assert.match(OPERATOR_INSTRUCTIONS.replace(/\n/g, " "), /ask for more than the rule it names, or for what no correct code can do\?/);
  assert.ok((REPORT_TOOL.schema as any).properties.lines);
  const good = report("a".repeat(32));
  assert.deepEqual(checkOperatorReport(JSON.parse(JSON.stringify(good))), good);
  for (const lines of ["", "a\nb", 7]) assert.throws(() => checkOperatorReport({ ...good, found: { ...good.found, lines } }));
});

test("[J-253#6] a path that a product's own report names is read only if it is a job's test", () => {
  assert.ok(isTestPath(FILE) && isTestPath("tests/J-1/more/deal.test.ts"));
  for (const p of ["tests/J-1/../../../etc/x.test.ts", "/etc/passwd", "src/deal.ts", "tests/J-1/.env", ""]) assert.equal(isTestPath(p), false, p);
});

test("[J-253#7] without the operator's budget no look is made, and the tries go on", async () => {
  const file = join(mkdtempSync(join(tmpdir(), "j-253-")), "operator-budget.json");
  const month = operatorMonth({ file, env: {}, factory: "acme/factory", now: NOW, aws: (() => { throw new Error("nothing is asked"); }) as any });
  assert.equal(month.ok, false);
  const s = await store();
  await refuse(s, 1, [DEALT]); await refuse(s, 2, [DEALT]);
  assert.deepEqual(await free(s), ["J-1"]);
});
