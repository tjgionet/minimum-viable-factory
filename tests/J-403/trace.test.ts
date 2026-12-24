// J-403 (PRD-004; ADR-0008; kit trace_completeness, E12): every agent call leaves a complete trace, and trace
// completeness is computed every run; an incomplete trace is a finding. The trace extends the run record (J-124) the
// agent job already hands the gate, so nothing is written twice:
//   src/run/trace.ts  tracer(): fed each model request and its response or error by the ledger; per intent it keeps
//     briefSha (SHA-256 of the intent's first prompt), modelId, and its calls in order: each model call
//     { tool: "model", inputSha, outputSha, costUsd, finishedAt }, and each tool call the harness answered (from the
//     next request's turns) { tool: <name>, inputSha (of its input JSON), outputSha (of the answer's text), costUsd: 0,
//     finishedAt }. A failed model call's outputSha is the SHA-256 of its error.
//   traceAgentVersion(role, modelId): the agent's version by code (J-107 roleVersion; "tests" is the test writer,
//     "implementation" the implementer; the design reviewer and reporter from their own instructions and tool).
//   traceCompleteness(traces) -> { rate, incomplete: { intentId, missing[] }[] }: a trace is complete when it has a
//     briefSha, an agentVersion, at least one call, and every call has inputSha, outputSha, a number costUsd and finishedAt.
//   recordTraceFindings(store, run) -> ids: one open "finding" node per incomplete trace, naming the run and intent
//     (ADR-0008 point 3: a finding links to the trace that produced it), and the missing fields.
//   src/run/run-ledger.ts runLedger({ modelId? }) puts traces on the run record; decodeRunRecord reads them strictly.
//   src/gate/run-record-cli.ts sets each trace's agentVersion itself and records the findings with the run.
// Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { decodeRunRecord, runLedger, workflowRunId } from "../../src/run/run-ledger.ts";
import { recordTraceFindings, traceAgentVersion, traceCompleteness } from "../../src/run/trace.ts";
import { roleVersion } from "../../src/run/agent-version.ts";
import { MemoryGraphStore } from "../../src/store/memory.ts";
import type { Model } from "../../src/run/run.ts";

const sha = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");
const ENV = { GITHUB_REPOSITORY: "tjgionet/minimum-viable-factory", GITHUB_RUN_ID: "51200000001", GITHUB_RUN_ATTEMPT: "1" };
const CAPS = { calls: 10, tokens: 100000, costUsd: 1, deadline: new Date(Date.UTC(2026, 11, 24, 23)) };

test("each intent's trace has its brief, agent version, every call with hashes and cost; a missing field is a finding [J-403#1]", async () => {
  // A fixture run: the builder reads a file with a tool, then answers.
  let n = 0;
  const inner: Model = async () => (++n === 1
    ? { output: "", calls: [{ id: "c1", name: "read_files", input: { paths: ["src/a.ts"] } }], tokens: 100, costUsd: 0.01 }
    : { output: "{\"files\":[]}", tokens: 50, costUsd: 0.005 });
  const writes: string[] = [];
  const clock = { t: 0 };
  const l = runLedger({ model: inner, runId: workflowRunId(ENV, "implementation"), caps: CAPS, now: () => new Date(Date.UTC(2026, 11, 24, 12, clock.t++)), write: (r) => writes.push(r), modelId: "anthropic.claude-sonnet-4-6" });
  await l.model({ intentId: "build:J-1", prompt: "the brief" });
  await l.model({ intentId: "build:J-1", prompt: "the brief", turns: [{ calls: [{ id: "c1", name: "read_files", input: { paths: ["src/a.ts"] } }], results: [{ id: "c1", text: "export const a = 1;" }] }] });
  const run = decodeRunRecord(writes.at(-1)!);
  l.finish("frontier-empty");
  const final = decodeRunRecord(writes.at(-1)!);
  assert.equal(final.traces?.length, 1);
  const t = final.traces![0]!;
  assert.equal(t.intentId, "build:J-1");
  assert.equal(t.briefSha, sha("the brief"));
  assert.equal(t.modelId, "anthropic.claude-sonnet-4-6");
  const model = t.modelId!;
  assert.deepEqual(t.calls.map((c) => c.tool), ["model", "read_files", "model"]);
  const tool = t.calls[1]!;
  assert.equal(tool.inputSha, sha(JSON.stringify({ paths: ["src/a.ts"] })));
  assert.equal(tool.outputSha, sha("export const a = 1;"));
  assert.deepEqual(t.calls.map((c) => c.costUsd), [0.01, 0, 0.005]);
  assert.ok(t.calls.every((c) => /^[0-9a-f]{64}$/.test(c.inputSha ?? "") && /^[0-9a-f]{64}$/.test(c.outputSha ?? "") && typeof c.finishedAt === "string"));
  assert.ok(run.traces && run.traces[0]!.calls.length === 3, "the interim record carries the trace too, so a crash keeps it");

  // The gate sets the agent version itself, by code.
  assert.equal(traceAgentVersion("implementation", model), roleVersion("implementer", model));
  assert.equal(traceAgentVersion("tests", model), roleVersion("test-writer", model));
  assert.match(traceAgentVersion("design-reviewer", model), /^[0-9a-f]{64}$/);
  assert.throws(() => traceAgentVersion("nobody", model));
  const versioned = { ...final, traces: [{ ...t, agentVersion: traceAgentVersion("implementation", model) }] };
  assert.deepEqual(traceCompleteness(versioned.traces), { rate: 1, incomplete: [] });

  // Deleting any one field makes completeness drop, and a finding appear naming the run, the intent and the field.
  const cases: [string, (x: any) => void][] = [
    ["briefSha", (x) => { delete x.briefSha; }],
    ["agentVersion", (x) => { delete x.agentVersion; }],
    ["outputSha", (x) => { delete x.calls[1].outputSha; }],
    ["inputSha", (x) => { delete x.calls[0].inputSha; }],
    ["costUsd", (x) => { delete x.calls[2].costUsd; }],
    ["finishedAt", (x) => { delete x.calls[2].finishedAt; }],
    ["calls", (x) => { x.calls = []; }],
  ];
  for (const [field, cut] of cases) {
    const broken = structuredClone(versioned.traces[0]!);
    cut(broken);
    const c = traceCompleteness([versioned.traces[0]!, broken]);
    assert.equal(c.rate, 0.5, field);
    assert.deepEqual(c.incomplete.map((i) => i.intentId), ["build:J-1"], field);
    assert.ok(c.incomplete[0]!.missing.some((m) => m.includes(field)), `${field}: ${c.incomplete[0]!.missing.join(", ")}`);
    const store = new MemoryGraphStore();
    const ids = await recordTraceFindings(store, { ...versioned, traces: [broken] });
    assert.equal(ids.length, 1, field);
    const f = await store.getNode(ids[0]!);
    assert.equal(f?.kind, "finding");
    assert.equal(f?.status, "open");
    assert.equal((f?.payload as any).trace.runId, versioned.runId);
    assert.equal((f?.payload as any).trace.intentId, "build:J-1");
    assert.ok(((f?.payload as any).missing as string[]).some((m) => m.includes(field)), field);
  }
  const clean = new MemoryGraphStore();
  assert.deepEqual(await recordTraceFindings(clean, versioned), []);

  // A trace that is not well formed is refused when the gate decodes the run record.
  const base = JSON.parse(Buffer.from(writes.at(-1)!, "base64").toString());
  for (const bad of [{ ...base, traces: "x" }, { ...base, traces: [{ ...base.traces[0], extra: 1 }] }, { ...base, traces: [{ ...base.traces[0], calls: [{ tool: "model", inputSha: "nothex" }] }] }]) {
    assert.throws(() => decodeRunRecord(Buffer.from(JSON.stringify(bad)).toString("base64")), JSON.stringify(bad).slice(0, 80));
  }

  // Every agent CLI hands the ledger its model, and the gate's ledger step versions the traces and records findings.
  for (const f of ["build-job/build-cli.ts", "reviewer/review-cli.ts", "reviewer/design-review-cli.ts", "reviewer/merge-cli.ts", "product-owner/revise-cli.ts", "product-owner/propose-cli.ts"]) {
    assert.match(readFileSync(new URL(`../../src/${f}`, import.meta.url), "utf8"), /githubLedger\(\{[^\n]*modelId:/, f);
  }
  const cli = readFileSync(new URL("../../src/gate/run-record-cli.ts", import.meta.url), "utf8");
  assert.match(cli, /traceAgentVersion\(/);
  assert.match(cli, /recordTraceFindings\(/);
  assert.match(cli, /traceCompleteness\(/);
});
