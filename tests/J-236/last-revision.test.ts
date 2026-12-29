// J-236 (ADR-0025): after a job's last review the product owner settles what is still open on it, and only a real decision
// reaches the owner. Found with Pong v3 (https://github.com/tjgionet/minimum-viable-factory/actions/runs/52450996322): nine
// challenges of a last review all waited for the owner, and none was a decision for them. The owner: "I shouldn't need to
// answer on the fireworks. The visibility requirement was clear in my first description."
//   src/reviewer/rounds.ts          HOLDS.lastRevision, LAST_REVISIONS, reviewHolds, lastReviewOf
//   src/product-owner/settle.ts     REVISER_LAST_RULES, readSettled, encodeSettlement, decodeSettlement, FOR_OWNER_RECORD
//   src/product-owner/revise.ts     reviseJobs({ last }) -> { patch, settled }
//   src/gate/challenge-records.ts   recordChallenges marks a job's last review; settleLast(settlement)
//   src/coordinator/next-step.ts    the last revision is the next step
//   src/reviewer/waiting.ts         openFindings says what is the owner's to decide
// No network. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseProductJobs, productStore } from "../../src/build-job/product-jobs.ts";
import { nextStep } from "../../src/coordinator/next-step.ts";
import { challengeRecords } from "../../src/gate/challenge-records.ts";
import { reviseJobs } from "../../src/product-owner/revise.ts";
import { decodeSettlement, encodeSettlement, REVISER_LAST_RULES, type Settled } from "../../src/product-owner/settle.ts";
import { prdJobs } from "../../src/reviewer/reviewer.ts";
import { HOLDS, LAST_REVISIONS, reviewHolds } from "../../src/reviewer/rounds.ts";
import { openFindings } from "../../src/reviewer/waiting.ts";
import { recordAgentWork } from "../../src/store/agent-work.ts";
import { appOptions, github, reader } from "../J-106/records-fake.ts";
import { GRAPH, OUTCOME, OUTCOME_FILE, PRD, PRD_PATH, PRODUCT, RECORDS } from "../J-103/tictactoe.ts";

/** The plan as J-3's first revision left it. */
const PLAN = (() => { const last = prdJobs(PRD).find((j) => j.id === "J-3")!.criteria.at(-1)!; return PRD.replace(`- ${last}`, `- ${last}\n- Each cell takes one mark`); })();
const J1_TESTS = { "tests/J-1/scaffold.test.ts": "// J-1's tests\n" };
const NOW = new Date("2026-12-29T12:00:00Z");

/** Tictactoe after its first review; the gate then records J-3's second and last one, which raises the given challenges. */
async function lastReviewed(missing: string[]) {
  const g = github({ main: { "graph.md": GRAPH, [PRD_PATH]: PLAN, ...J1_TESTS } });
  g.commitRecords(RECORDS, "the records after one review");
  const gate = challengeRecords(appOptions(g));
  const j3 = prdJobs(PLAN).find((j) => j.id === "J-3")!;
  const r = await gate.recordChallenges({ repository: PRODUCT, outcome: OUTCOME_FILE, prd: PRD_PATH, jobs: [j3], challenges: missing.map((m) => ({ job: "J-3", missing: m, why: "w" })) });
  assert.ok(r.ok, JSON.stringify(r));
  const prd = () => g.world.main[PRD_PATH]!;
  const store = async () => productStore(parseProductJobs(GRAPH, (p) => (p === PRD_PATH ? prd() : undefined)), reader(g.recordsFiles()));
  const open = async () => (await openFindings(await store(), ["J-3"], async () => false));
  const ids = (await store()).listNodes({ graph: "exploration", kind: "finding" }).then((ns) => ns.filter((n) => n.status === "open" && n.payload?.["jobId"] === "J-3").map((n) => ({ id: n.id, missing: String(n.payload!["missing"]) })));
  const holds = async () => reviewHolds(await store(), ["J-3"], new Set());
  const change = () => { g.world.main = { ...g.world.main, [PRD_PATH]: prd().replace(`- ${j3.criteria.at(-1)!}`, `- ${j3.criteria.at(-1)!}\n- A tap during the bot's move does nothing`) }; };
  const settle = (settled: Settled[]) => gate.settleLast({ repository: PRODUCT, outcome: OUTCOME_FILE, settled });
  return { g, gate, store, open, ids: await ids, holds, change, settle };
}
const said = (c: { id: string }, how: Settled["how"], reason = "the outcome says so"): Settled => ({ challenge: c.id, job: "J-3", how, reason });

test("a job's last review leaves its challenges to the product owner's last revision, not to the owner", async () => {
  const w = await lastReviewed(["a tap while the bot moves"]);
  const h = await w.holds();
  assert.deepEqual([...h.held], [["J-3", HOLDS.lastRevision]]);
  assert.deepEqual(h.waiting, []);
  assert.deepEqual(await w.open(), [], "the console asks nothing");
  const step = await nextStep({ product: PRODUCT, outcomes: [OUTCOME_FILE], graph: GRAPH, prd: (p) => (p === PRD_PATH ? PLAN : undefined), store: await w.store(), tested: async (j) => j !== "J-3", decided: [], now: NOW });
  assert.deepEqual(step, { step: "revise", outcome: OUTCOME_FILE });

  // It is not made again and again: after LAST_REVISIONS revisions that settled nothing, the owner is asked after all.
  const s = await w.store();
  for (let i = 0; i < LAST_REVISIONS; i++) {
    assert.equal((await reviewHolds(s, ["J-3"], new Set())).held.get("J-3"), HOLDS.lastRevision);
    await recordAgentWork(s, { role: "reviser", agentVersion: "a".repeat(64), jobs: ["J-3"], what: "revision", at: NOW });
  }
  assert.equal((await reviewHolds(s, ["J-3"], new Set())).held.get("J-3"), HOLDS.waitingForOwner);
});

test("settled challenges close with their reasons, and only one left to the owner is asked, with what is to be decided", async () => {
  const w = await lastReviewed(["a tap while the bot moves", "two marks in one cell", "which of two sounds plays"]);
  const [tap, two, sound] = w.ids as [any, any, any];
  w.change();
  const r = await w.settle([said(tap, "changed"), said(two, "kept", "J-3's first criterion covers it"), said(sound, "owner", "the outcome names both sounds")]);
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepEqual([r.closed, r.forOwner], [[tap.id, two.id], [sound.id]]);
  assert.deepEqual([...(await w.holds()).held], [["J-3", HOLDS.waitingForOwner]]);
  const asked = await w.open();
  assert.deepEqual(asked.map((f) => f.challenge), [sound.id]);
  assert.match(asked[0]!.text, /the outcome names both sounds/);
  const kept = (await (await w.store()).listNodes({ graph: "exploration", kind: "challenge-resolution" })).filter((n) => n.payload?.["challengeId"] === two.id);
  assert.deepEqual(kept.map((n) => [n.payload!["by"], n.payload!["how"], n.payload!["reason"]]), [["product-owner", "kept", "J-3's first criterion covers it"]]);
});

test("a job whose last challenges are all settled may be built, and is not reviewed again", async () => {
  const w = await lastReviewed(["two marks in one cell"]);
  assert.ok((await w.settle([said(w.ids[0]!, "kept")])).ok);
  assert.deepEqual([...(await w.holds()).held], [["J-3", HOLDS.roundsUsed]]);
});

test("the gate settles nothing it cannot check: a missing answer, a change that is not there, or a mandate set aside", async () => {
  const w = await lastReviewed(["a tap while the bot moves", "ER-003 forbids a public endpoint"]);
  const [tap, mandate] = w.ids as [any, any];
  const refused = async (s: Settled[], why: RegExp) => { const r = await w.settle(s); assert.ok(!r.ok); assert.match(r.detail, why); };
  await refused([said(tap, "kept")], /has no answer/);
  await refused([said(tap, "changed"), said(mandate, "owner")], /did not change/);
  await refused([said(tap, "kept"), said(mandate, "kept")], /names a mandate/);
  await refused([said(tap, "kept"), said(tap, "kept"), said(mandate, "owner")], /twice/);
  assert.deepEqual([...(await w.holds()).held], [["J-3", HOLDS.lastRevision]], "nothing was written");
  assert.ok((await w.settle([said(tap, "kept"), said(mandate, "owner")])).ok);
  await refused([said(mandate, "owner")], /not its last revision's to settle/);
});

test("the product owner is told that this answer settles them, and mends one that leaves a challenge out", async () => {
  const j3 = prdJobs(PRD).find((j) => j.id === "J-3")!, prompts: string[] = [];
  const ask = (answers: string[]) => reviseJobs({
    intentId: "I", outcome: { file: OUTCOME_FILE, text: OUTCOME }, repository: PRODUCT, prd: { path: PRD_PATH, text: PRD }, proven: [], last: ["J-3"], marker: "M".repeat(32),
    challenges: [{ id: "11111111-1111-4111-8111-111111111111", job: "J-3", missing: "two marks in one cell", why: "w" }],
    call: (async (r: any) => { prompts.push(r.prompt); return { output: answers[Math.min(prompts.length, answers.length) - 1]!, tokens: 1, costUsd: 0.001 }; }) as any,
  });
  const kept = { challenge: 1, how: "kept", reason: "the first criterion covers it" };
  const r = await ask([JSON.stringify({ jobs: [], settled: [] }), JSON.stringify({ jobs: [], settled: [kept] })]);
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepEqual([r.patch.jobs, r.patch.content], [[], PRD]);
  assert.deepEqual(r.settled, [{ challenge: "11111111-1111-4111-8111-111111111111", job: "J-3", how: "kept", reason: kept.reason }]);
  assert.ok(prompts[0]!.includes(REVISER_LAST_RULES));
  assert.match(REVISER_LAST_RULES, /What the outcome makes clear is never asked again/);
  assert.match(prompts[1]!, /settled leaves out challenge 1/);
  prompts.length = 0;
  const changed = await ask([JSON.stringify({ jobs: [{ id: "J-3", criteria: [...j3.criteria, "A marked cell keeps its mark"] }], settled: [{ ...kept, how: "changed" }] })]);
  assert.ok(changed.ok, JSON.stringify(changed));
  assert.deepEqual(changed.patch.jobs, ["J-3"]);
});

test("the settlement reaches the gate as data, after the revision is merged", () => {
  const s = { repository: PRODUCT, outcome: OUTCOME_FILE, settled: [{ challenge: "11111111-1111-4111-8111-111111111111", job: "J-3", how: "kept" as const, reason: "r" }] };
  assert.deepEqual(decodeSettlement(encodeSettlement(s)), s);
  for (const bad of [{ ...s, more: 1 }, { ...s, settled: [] }, { ...s, settled: [{ ...s.settled[0], how: "dismissed" }] }, { ...s, settled: [{ ...s.settled[0], challenge: "x" }] }]) assert.throws(() => decodeSettlement(encodeSettlement(bad as any)));
  const yml = readFileSync(new URL("../../.github/workflows/product-owner-revise.yml", import.meta.url), "utf8");
  const job = yml.slice(yml.indexOf("\n  settle:"), yml.indexOf("\n  ledger:"));
  assert.match(job, /needs: \[revise, apply\]/);
  assert.match(job, /needs\.apply\.result != 'failure'/);
  assert.match(job, /environment: factory-gate/);
  assert.match(job, /records-cli\.ts settle/);
});
