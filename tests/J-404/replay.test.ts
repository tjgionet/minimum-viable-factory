// J-404 (PRD-004; ADR-0008): a run can be replayed from its records. The owner, 2026-12-24, approved the design: the
// agent job hands the content of each call to the gate as an artifact (ADR-0008 point 2), the gate's ledger job reads it
// (actions: read), checks it against the trace's hashes, and stores it in the product's records; a script then
// reconstructs, for any intent, what the agent was given and what it did, from state/ alone.
//   src/run/trace.ts tracer().content(): per intent, the first prompt and, for each model call, the tools offered, the
//     choice, the image hashes, the turns since the last call, and the reply (or the error). requestShaOf(...) is the
//     model call's input hash, computed from those parts.
//   src/run/replay.ts replayIntent(trace, content) -> { intentId, brief, calls: { tool, status }[], matched }: the brief
//     and every call rebuilt from the content and compared by hash, in order; replayRun(run, content); replayFromState(
//     read, runId) reads state/runs.jsonl and state/traces/<file>.json through read, and nothing else.
//   src/run/run-ledger.ts githubLedger writes the content to $RUNNER_TEMP/trace-content/trace.json after every call.
//   The agent jobs upload it (trace-<job>); the ledger jobs read it with actions: read; src/gate/run-record-cli.ts writes
//   it to the product's records as state/traces/<file>.json (traceFileName(runId)).
// Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runLedger, workflowRunId, encodeRunRecord } from "../../src/run/run-ledger.ts";
import { replayFromState, replayIntent, traceFileName } from "../../src/run/replay.ts";
import type { Model } from "../../src/run/run.ts";

const ENV = { GITHUB_REPOSITORY: "tjgionet/minimum-viable-factory", GITHUB_RUN_ID: "51200000002", GITHUB_RUN_ATTEMPT: "1" };
const CAPS = { calls: 10, tokens: 100000, costUsd: 1, deadline: new Date(Date.UTC(2026, 11, 24, 23)) };

async function fixtureRun() {
  let n = 0;
  const inner: Model = async () => (++n === 1
    ? { output: "", calls: [{ id: "c1", name: "read_files", input: { paths: ["src/a.ts"] } }], tokens: 100, costUsd: 0.01 }
    : { output: "{\"files\":[]}", tokens: 50, costUsd: 0.005 });
  const contents: string[] = [];
  const t = { i: 0 };
  const l = runLedger({ model: inner, runId: workflowRunId(ENV, "implementation"), caps: CAPS, now: () => new Date(Date.UTC(2026, 11, 24, 12, t.i++)), write: () => {}, writeContent: (c) => contents.push(c), modelId: "anthropic.claude-sonnet-4-6" });
  const tools = [{ name: "write_files", description: "w", input: {} }, { name: "read_files", description: "r", input: {} }] as never;
  const r1 = await l.model({ intentId: "J-50/impl", prompt: "the brief", tools, choice: "any" });
  await l.model({ intentId: "J-50/impl", prompt: "the brief", tools, choice: "write_files", turns: [{ calls: r1.calls!, results: [{ id: "c1", text: "src/a.ts\n\nexport const a = 1;" }] }] });
  const run = l.finish("frontier-empty");
  return { run, content: JSON.parse(contents.at(-1)!) };
}

test("a run is replayed from state/ alone, matching its prompt and every call by hash [J-404#1]", async () => {
  const { run, content } = await fixtureRun();
  const trace = run.traces![0]!;

  // The replay of a fixture intent matches its prompt and its model and tool calls, in order.
  const ok = replayIntent(trace, content.intents[0]);
  assert.equal(ok.brief, "match");
  assert.deepEqual(ok.calls.map((c) => `${c.tool}:${c.status}`), ["model:match", "read_files:match", "model:match"]);
  assert.equal(ok.matched, true);

  // A changed byte in the stored content is a mismatch, named by its call.
  const tampered = structuredClone(content.intents[0]);
  tampered.calls[1].newTurns[0].results[0].text = "src/a.ts\n\nexport const a = 2;";
  const bad = replayIntent(trace, tampered);
  assert.equal(bad.matched, false);
  assert.deepEqual(bad.calls.map((c) => c.status), ["match", "mismatch", "mismatch"]);
  const badBrief = replayIntent(trace, { ...content.intents[0], prompt: "another brief" });
  assert.equal(badBrief.brief, "mismatch");

  // From state/ alone: the run record from runs.jsonl and the content from state/traces/; nothing else is read.
  const file = `traces/${traceFileName(run.runId)}`;
  assert.match(traceFileName(run.runId), /^[A-Za-z0-9._-]+\.json$/);
  const read = new Map<string, string>([
    ["runs.jsonl", `${JSON.stringify({ op: "run", run: JSON.parse(Buffer.from(encodeRunRecord(run), "base64").toString("utf8")) })}\n`],
    [file, JSON.stringify(content)],
  ]);
  const asked: string[] = [];
  const fromState = await replayFromState(async (p) => { asked.push(p); return read.get(p); }, run.runId);
  assert.equal(fromState.found, true);
  assert.equal(fromState.intents[0]!.matched, true);
  assert.deepEqual(asked.sort(), [file, "runs.jsonl"].sort());
  const none = await replayFromState(async (p) => (p === "runs.jsonl" ? read.get(p) : undefined), run.runId);
  assert.equal(none.found, true);
  assert.equal(none.recorded, false, "a run with no stored content replays as not recorded");

  // The plumbing: every agent job uploads its content; every ledger job reads it; the gate stores it.
  const wf = (f: string) => readFileSync(new URL(`../../.github/workflows/${f}`, import.meta.url), "utf8");
  for (const f of ["build-job.yml", "design-review.yml", "product-owner.yml", "product-owner-revise.yml", "reviewer.yml"]) {
    const t = wf(f);
    assert.match(t, /actions\/upload-artifact@[0-9a-f]{40}/, `${f} uploads the trace's content`);
    assert.match(t, /name: trace-\$\{\{ github\.job \}\}/, f);
    const ledger = t.slice(t.indexOf("\n  ledger:"));
    assert.match(ledger, /actions: read/, `${f}'s ledger job reads the artifacts`);
  }
  const cli = readFileSync(new URL("../../src/gate/run-record-cli.ts", import.meta.url), "utf8");
  assert.match(cli, /traceFileName/);
  assert.match(cli, /replayRun/);
});
