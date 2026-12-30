// J-260 (ADR-0058 point 2): the version the owner liked is taken only when a review has read it, no challenge on it is open, and
// every requirement that binds the product is met or waived; and the reviewer can read it, though its tests came first.
// No network. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseProductJobs } from "../../src/build-job/product-jobs.ts";
import { challengeRecords } from "../../src/gate/challenge-records.ts";
import { firstVersionRecords } from "../../src/gate/first-version.ts";
import { prdJobs } from "../../src/reviewer/reviewer.ts";
import { reviewForOutcome } from "../../src/reviewer/review-run.ts";
import { FACTORY, GRAPH, OUTCOME, OUTCOME_FILE, PRD, PRD_PATH, PRODUCT } from "../J-103/tictactoe.ts";
import { appOptions, github, writes } from "../J-106/records-fake.ts";

const JOB = parseProductJobs(GRAPH, (p) => (p === PRD_PATH ? PRD : undefined))[0]!, RULES = JOB.criteria.map((_, i) => `${JOB.id}#${i + 1}`);
const READ = prdJobs(PRD).find((j) => j.id === JOB.id)!, TEST = `tests/${JOB.id}/all.test.ts`, COPIES = `tests/${JOB.id}/broken-copies.json`;
const AT = "2026-12-19T16:07:32.000Z", line = (o: object) => JSON.stringify(o) + "\n";
const MANDATE = { id: "ER-9", folder: "ER-9-x", title: "x", owner: "tjgionet", status: "in-force", criteria: [{ id: "ER-9#1", text: "x", check: "no_secrets" }], concepts: [] };
const WAIVED = () => ({ has: () => true }), NOT = () => ({ has: () => false });

/** A product whose liked version is on main, proven, with its broken copies; its requirement's check passed or not. */
function liked(o: { requirement?: boolean; copies?: boolean } = {}) {
  const g = github({ main: { "graph.md": GRAPH, [PRD_PATH]: PRD, [TEST]: "// its tests\n", ...(o.copies === false ? {} : { [COPIES]: "[]" }) } });
  const commit = g.world.refs["heads/main"] ?? Object.entries(g.world.refs).find(([k]) => k.endsWith("main"))![1];
  const evidence = (testNode: string, checkType: string, passed: boolean, criteria: string[]) => line({ op: "evidence", evidence: { testNode, checkType, passed, runAt: AT, commit, runLink: "https://github.com/x/y/actions/runs/1", criteria } });
  g.commitRecords({
    "state/nodes.jsonl": line({ op: "node", node: { id: TEST, graph: "exploration", kind: "test", title: TEST, payload: { job: JOB.id } } }) + line({ op: "node", node: { id: "enterprise/ER-9#1", graph: "exploration", kind: "test", title: "ER-9#1", payload: {} } }),
    "state/edges.jsonl": [JOB.id, ...RULES].map((dst) => line({ op: "edge", edge: { src: TEST, dst, kind: "proves" } })).join(""),
    "state/evidence.jsonl": evidence(TEST, "integration", true, RULES) + evidence(TEST, "type_check", true, []) + evidence("enterprise/ER-9#1", "static", o.requirement !== false, ["ER-9#1"]),
  }, "records so far");
  const report = { commit, copies: RULES.map((criterion) => ({ criterion, path: "src/main.ts", result: "caught" })) };
  return {
    g,
    review: (...missing: string[]) => challengeRecords(appOptions(g)).recordChallenges({ repository: PRODUCT, outcome: OUTCOME_FILE, prd: PRD_PATH, jobs: [READ], challenges: missing.map((m) => ({ job: JOB.id, missing: m, why: "a child would be stuck" })) } as any),
    take: (waived = NOT): Promise<any> => firstVersionRecords(appOptions(g), { mandates: [MANDATE] as any, waived }).record({ repository: PRODUCT, job: JOB.id, report: report as never }),
  };
}

test("[J-260#1] a version no review has read is not taken; one that a review read and found nothing in is", async () => {
  const p = liked();
  const no = await p.take();
  assert.deepEqual([no.ok, no.reason], [false, "not_reviewed"], JSON.stringify(no));
  assert.match(no.detail, new RegExp(`${JOB.id}\\b`));
  assert.deepEqual(writes(p.g), []);
  const r = await p.review();
  assert.ok(r.ok && r.opened.length === 0, JSON.stringify(r));
  const yes = await p.take();
  assert.equal(yes.ok, true, JSON.stringify(yes));
});

test("[J-260#2] one with an open challenge is not taken, and the refusal names it; dismissed by the owner, it is", async () => {
  const p = liked(), r = await p.review("nothing says what a draw looks like");
  assert.ok(r.ok, JSON.stringify(r));
  const no = await p.take();
  assert.equal(no.reason, "open_challenge", JSON.stringify(no));
  assert.ok(no.detail.includes(r.opened[0]!) && /draw/.test(no.detail), no.detail);
  const d = await challengeRecords(appOptions(p.g)).dismiss({ repository: PRODUCT, challenge: r.opened[0]!, by: FACTORY.split("/")[0]!, reason: "I saw it and it is clear" });
  assert.ok(d.ok, JSON.stringify(d));
  assert.equal((await p.take()).ok, true);
});

test("[J-260#3] one with a requirement that is not met is not taken unless it is waived", async () => {
  const p = liked({ requirement: false });
  await p.review();
  const no = await p.take();
  assert.equal(no.reason, "requirement_not_met", JSON.stringify(no));
  assert.match(no.detail, /ER-9\b/);
  assert.equal((await p.take(WAIVED)).ok, true);
});

test("[J-260#4] the gate records a review of a tested job only while it is a liked version that waits", async () => {
  const other = await liked({ copies: false }).review("x is missing");
  assert.ok(!other.ok && other.reason === "tested", JSON.stringify(other));
  const p = liked();
  await p.review();
  assert.equal((await p.take()).ok, true);
  const again = await p.review("x is missing");
  assert.ok(!again.ok && again.reason === "tested", JSON.stringify(again));
});

test("[J-260#5] the reviewer reads a liked version that waits, though its tests exist, and not once it is taken", async () => {
  const run = async (g: ReturnType<typeof github>, copies: boolean) => {
    const records = g.recordsFiles() as Record<string, string>;
    const r = await reviewForOutcome({
      outcomeFile: OUTCOME_FILE, readOutcome: () => OUTCOME, factoryRepository: FACTORY,
      readFile: async (_: string, path: string) => ({ "graph.md": GRAPH, [PRD_PATH]: PRD, ...(copies ? { [COPIES]: "[]" } : {}) } as Record<string, string>)[path],
      readRecords: async () => (f: string) => records[`state/${f}`], hasTests: async () => true,
      model: async () => ({ output: JSON.stringify({ challenges: [] }), tokens: 1000, costUsd: 0.01 }),
      caps: { calls: 1, tokens: 100_000, costUsd: 1, deadline: new Date(Date.parse(AT) + 60_000) }, now: () => new Date(AT),
    });
    return r.ok ? r.jobs.map((j) => j.id) : r.reason;
  };
  const p = liked();
  assert.deepEqual(await run(p.g, true), [JOB.id]);
  assert.equal(await run(p.g, false), "nothing_to_review");
  await p.review();
  assert.equal((await p.take()).ok, true);
  assert.equal(await run(p.g, true), "nothing_to_review");
});

test("[J-260#6] the workflow's gate asks for the review and for every requirement and decision that binds products", () => {
  const cli = readFileSync(new URL("../../src/gate/first-version-cli.ts", import.meta.url), "utf8");
  assert.match(cli, /mandates: \[\.\.\.readEnterpriseMandates\(enterprise\), \.\.\.readArchitectureMandates\(adr\)\], waived: \(product: string, now: Date\) => waiversFor\(waivers, product, now\)/);
  assert.match(cli, /firstVersionRecords\(\{[^\n]*\}, must\)/);
});
