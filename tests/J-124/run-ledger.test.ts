// J-124 (kit SPEC E7, E12, section 14 WO1 and WO5; the kit's `runs` table): every agent workflow run leaves a run
// record in its product's records, whatever its end, and the product's outcomes are computed from them.
// Why: spend was tracked by scraping workflow logs, with a guessed margin for failed calls, and the factory could not
// state cost per proven job or lead time (QUICK_ASSESSMENT question 10).
//   src/run/run-ledger.ts
//     runLedger({ model, runId, caps, now, write }) -> { model, usage, finish(endedBy, { cap?, intentId?, error? }) }
//       every call counts; a ModelCallError's usage is added, or the call counted in usage.unpricedCalls; after every
//       call write(record) with endedBy "error" ("the run did not finish"), so a crash leaves it; finish writes the
//       final record, unless no call was made.
//     encodeRunRecord / decodeRunRecord: one base64 line, decoded strictly (runId is a workflow run link + "#role").
//     workflowRunId(env, role), githubLedger({ env, role, model, caps, now, repository? }) -> outputs run and
//       run_repository; endedBy(result) -> "frontier-empty" | "cap" (reason cap_reached) | "no-progress".
//   src/gate/run-records.ts  recordRunOnce(store, run) -> false if its runId is already recorded;
//     isThisWorkflowRun(runId, env).
//   src/build-job/product-jobs.ts productStore(jobs, records?, { createdAt? }) sets each job's payload.createdAt.
//   src/measure/product-measures.ts  jobsCreatedAt(store): the earliest product-owner work naming each job;
//     productMeasures(jobs, records, now) -> { outcomes (computeOutcomes), runs, unpricedCalls, jobsWithCreation }.
//   Each agent CLI wraps its model in githubLedger and calls ledger.finish(endedBy(result)); each agent workflow has a
//   ledger job (factory-gate, `!cancelled()`) that hands its agent jobs' run records to src/gate/run-record-cli.ts.
// No network calls. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { decodeRunRecord, encodeRunRecord, endedBy, runLedger, workflowRunId } from "../../src/run/run-ledger.ts";
import { ModelCallError, type Model, type RunCaps } from "../../src/run/run.ts";
import { isThisWorkflowRun, recordRunOnce } from "../../src/gate/run-records.ts";
import { parseProductJobs, PRODUCT_CHECKS, productStore } from "../../src/build-job/product-jobs.ts";
import { jobsCreatedAt, productMeasures } from "../../src/measure/product-measures.ts";
import { GRAPH, PRD, PRD_PATH } from "../J-103/tictactoe.ts";

const ENV = { GITHUB_REPOSITORY: "tjgionet/minimum-viable-factory", GITHUB_RUN_ID: "51200000000", GITHUB_RUN_ATTEMPT: "1" };
const RUN_ID = workflowRunId(ENV, "implementation");
const T = (m: number) => new Date(Date.UTC(2026, 11, 23, 10, m));
const CAPS: RunCaps = { calls: 50, tokens: 2_000_000, costUsd: 3, deadline: T(60) };

test("the ledger counts every call, a failed call's usage too, and writes the record after each call", async () => {
  const writes: string[] = [];
  let n = 0;
  const inner: Model = async () => {
    n++;
    if (n === 2) throw new ModelCallError("stopped with max_tokens", { tokens: 33000, costUsd: 0.48 });
    if (n === 3) throw new ModelCallError("Read timeout");
    return { output: "", tokens: 1000, costUsd: 0.01, cacheReadTokens: 400 };
  };
  let clock = 0;
  const l = runLedger({ model: inner, runId: RUN_ID, caps: CAPS, now: () => T(clock++), write: (r) => writes.push(r) });
  await l.model({ intentId: "i", prompt: "p" });
  await assert.rejects(l.model({ intentId: "i", prompt: "p" }), ModelCallError);
  await assert.rejects(l.model({ intentId: "i", prompt: "p" }), ModelCallError);
  assert.deepEqual(l.usage, { calls: 3, tokens: 34000, costUsd: 0.49, cacheReadTokens: 400, unpricedCalls: 1 });
  assert.equal(writes.length, 3, "one record after every call");
  const interim = decodeRunRecord(writes[2]!);
  assert.equal(interim.endedBy, "error");
  assert.match(interim.error ?? "", /did not finish/);
  const final = l.finish("no-progress", { intentId: "build:J-30" });
  assert.equal(writes.length, 4);
  assert.deepEqual(decodeRunRecord(writes[3]!), final);
  assert.equal(final.endedBy, "no-progress");
  assert.equal(final.runId, "https://github.com/tjgionet/minimum-viable-factory/actions/runs/51200000000/attempts/1#implementation");
});

test("a run with no model call writes nothing", () => {
  const writes: string[] = [];
  const l = runLedger({ model: async () => ({ output: "", tokens: 0, costUsd: 0 }), runId: RUN_ID, caps: CAPS, now: () => T(0), write: (r) => writes.push(r) });
  l.finish("no-progress");
  assert.deepEqual(writes, []);
});

test("the record decodes strictly", () => {
  const r = { runId: RUN_ID, startedAt: T(0), endedAt: T(5), endedBy: "frontier-empty" as const, usage: { calls: 2, tokens: 10, costUsd: 0.1 }, caps: CAPS };
  assert.deepEqual(decodeRunRecord(encodeRunRecord(r)), r);
  const enc = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64");
  const base = JSON.parse(Buffer.from(encodeRunRecord(r), "base64").toString());
  for (const bad of [{ ...base, runId: "https://evil.example/x" }, { ...base, endedBy: "done" }, { ...base, usage: { ...base.usage, costUsd: -1 } }, { ...base, extra: 1 }]) {
    assert.throws(() => decodeRunRecord(enc(bad)), JSON.stringify(bad).slice(0, 60));
  }
  assert.throws(() => decodeRunRecord("not base64!"));
  assert.equal(endedBy({ ok: true }), "frontier-empty");
  assert.equal(endedBy({ ok: false, reason: "cap_reached" }), "cap");
  assert.equal(endedBy({ ok: false, reason: "bad_output" }), "no-progress");
});

const JOBS = parseProductJobs(GRAPH, (p) => (p === PRD_PATH ? PRD : undefined));

test("the gate records a run once, and only a run of this workflow", async () => {
  const store = await productStore(JOBS);
  const r = { runId: RUN_ID, startedAt: T(0), endedAt: T(5), endedBy: "frontier-empty" as const, usage: { calls: 2, tokens: 10, costUsd: 0.1 }, caps: CAPS };
  assert.equal(await recordRunOnce(store, r), true);
  assert.equal(await recordRunOnce(store, r), false);
  assert.equal((await store.listRuns()).length, 1);
  assert.ok(isThisWorkflowRun(RUN_ID, ENV));
  assert.ok(!isThisWorkflowRun(RUN_ID, { ...ENV, GITHUB_RUN_ID: "1" }));
});

test("jobs get their creation time from the product owner's work, and outcomes count the runs' cost", async () => {
  const line = (o: unknown) => JSON.stringify(o) + "\n";
  const files: Record<string, string> = { "nodes.jsonl": "", "edges.jsonl": "", "evidence.jsonl": "", "runs.jsonl": "" };
  files["nodes.jsonl"] += line({ op: "node", node: { id: "w1", graph: "exploration", kind: "agent-work", title: "po", status: "open", payload: { role: "product-owner", agentVersion: "a".repeat(64), jobs: ["J-1", "J-2"], what: "proposal", at: T(0).toISOString() } } });
  for (const j of ["J-1", "J-2"]) {
    const t = `tests/${j}/a.spec.ts`;
    files["nodes.jsonl"] += line({ op: "node", node: { id: t, graph: "exploration", kind: "test", title: t, status: "open", payload: { job: j } } });
    files["edges.jsonl"] += line({ op: "edge", edge: { src: t, dst: j, kind: "proves" } });
    for (const checkType of PRODUCT_CHECKS) files["evidence.jsonl"] += line({ op: "evidence", evidence: { testNode: t, checkType, passed: true, runAt: T(j === "J-1" ? 30 : 50).toISOString(), commit: "c".repeat(40), runLink: "https://github.com/o/p/actions/runs/1" } });
  }
  files["runs.jsonl"] += line({ op: "run", run: { runId: RUN_ID, startedAt: T(10).toISOString(), endedAt: T(20).toISOString(), endedBy: "frontier-empty", usage: { calls: 4, tokens: 100, costUsd: 0.8, unpricedCalls: 1 }, caps: { ...CAPS, deadline: CAPS.deadline.toISOString() } } });
  const read = (f: string) => files[f];
  const first = await productStore(JOBS, read);
  assert.deepEqual([...(await jobsCreatedAt(first)).entries()].sort(), [["J-1", T(0).toISOString()], ["J-2", T(0).toISOString()]]);
  const withCreated = await productStore(JOBS, read, { createdAt: new Map([["J-1", T(0).toISOString()]]) });
  assert.equal((await withCreated.getNode("J-1"))?.payload?.["createdAt"], T(0).toISOString());
  const m = await productMeasures(JOBS, read, T(59));
  const v = (k: string) => m.outcomes.values.find((x) => x.outcome === k)?.value;
  assert.equal(m.runs, 1);
  assert.equal(m.unpricedCalls, 1);
  assert.equal(m.jobsWithCreation, 2);
  assert.equal(v("WO5-cost"), 0.4, "$0.80 over two proven jobs");
  assert.equal(v("WO1"), 0.7, "median of 0.5 h and 0.83 h, to one place");
});

for (const cli of ["src/build-job/build-cli.ts", "src/product-owner/propose-cli.ts", "src/product-owner/revise-cli.ts", "src/reviewer/review-cli.ts", "src/reviewer/design-review-cli.ts", "src/reviewer/merge-cli.ts"]) {
  test(`${cli} counts its calls through the ledger and records how the run ended`, () => {
    const text = readFileSync(new URL(`../../${cli}`, import.meta.url), "utf8");
    assert.match(text, /const ledger = githubLedger\(\{ env, role: /);
    assert.match(text, /model: ledger\.model,/);
    assert.match(text, /ledger\.finish\(endedBy\(result\)\);/);
  });
}

for (const [wf, jobs] of [["build-job", ["tests", "implementation"]], ["product-owner", ["propose"]], ["product-owner-revise", ["revise"]], ["reviewer", ["review"]], ["design-review", ["review", "report"]]] as const) {
  test(`${wf}.yml hands every agent job's run record to a ledger job that runs whatever their end`, () => {
    const text = readFileSync(new URL(`../../.github/workflows/${wf}.yml`, import.meta.url), "utf8");
    const ledger = text.slice(text.indexOf("\n  ledger:\n"));
    assert.ok(ledger.length > 20, "a ledger job");
    // The owner-only condition first, as every job's (tests/J-103/revise-workflow.test.ts), then !cancelled(): the
    // ledger runs whatever its agent jobs' end (fixed 2026-12-23: the first form put !cancelled() first).
    assert.match(ledger, /if: github\.repository == 'tjgionet\/minimum-viable-factory' && github\.actor == github\.repository_owner && !cancelled\(\)\n/);
    assert.match(ledger, /environment: factory-gate/);
    assert.match(ledger, new RegExp(`needs: \\[${jobs.join(", ")}\\]`));
    for (const j of jobs) {
      assert.match(ledger, new RegExp(`\\$\\{\\{ needs\\.${j}\\.outputs\\.run \\}\\}`));
      assert.match(text, new RegExp(`run: \\$\\{\\{ steps\\.[a-z]+\\.outputs\\.run \\}\\}`));
    }
    assert.match(ledger, /run: node src\/gate\/run-record-cli\.ts/);
  });
}
