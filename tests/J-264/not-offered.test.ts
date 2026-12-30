// J-264 (kit H2, E12; ADR-0007 point 4): a live agent's call to a tool it was not given is recorded, with what it cost. What led to it:
// J-259's tests used a model that hands on any call, and the code that reads Bedrock's replies ends the run at such a one, before
// the reply is kept. No network: the AWS CLI is faked. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { FILES_TOOL, proposeStage } from "../../src/build-job/build-job.ts";
import { bedrockCliModel } from "../../src/run/bedrock-cli.ts";
import { ModelCallError } from "../../src/run/run.ts";
import { outsideCalls } from "../../src/run/role-tools.ts";
import { decodeRunRecord, runLedger, workflowRunId } from "../../src/run/run-ledger.ts";
import type { RunContent } from "../../src/run/trace.ts";
import { caps, snapshot, stage, T0 } from "../J-113/fixture.ts";

const ENV = { GITHUB_REPOSITORY: "acme/factory", GITHUB_RUN_ID: "51200000001", GITHUB_RUN_ATTEMPT: "1" };
const bedrock = (content: unknown[], modelId = "us.anthropic.claude-sonnet-5-6") => bedrockCliModel({ modelId, region: "us-east-1", maxTokens: 1000, tool: FILES_TOOL,
  exec: () => ({ status: 0, stderr: "", stdout: JSON.stringify({ output: { message: { role: "assistant", content } }, stopReason: "tool_use", usage: { inputTokens: 1000, outputTokens: 500 } }) }) });
const use = (name: string, input: unknown = {}, toolUseId = "t1") => ({ toolUse: { toolUseId, name, input } });

test("[J-264#1] through the code that reads Bedrock's replies, such a call leaves the role, the tool and what it cost", async () => {
  for (const name of ["fetch_url", 'odd "name" \\ here', "x".repeat(300)]) {
    let content = "", record = "";
    const l = runLedger({ model: bedrock([use(name)]), runId: workflowRunId(ENV, "implementation"), caps: caps(), now: () => T0, write: (r) => { record = r; }, writeContent: (c) => { content = c; } });
    await assert.rejects(proposeStage({ ...stage({ stage: "implementation", snap: snapshot(), model: l.model }) }));
    const run = decodeRunRecord(record);
    assert.deepEqual(outsideCalls(run, JSON.parse(content) as RunContent).map((c) => [c.role, c.tool]), [["implementation", name.slice(0, 80)]]);
    assert.ok(run.usage.costUsd > 0 && run.usage.tokens === 1500 && run.usage.unpricedCalls === undefined, JSON.stringify(run.usage));
  }
});

test("[J-264#2] whatever is wrong with a reply, what it cost goes with the error", async () => {
  const tools = [FILES_TOOL], ask = { intentId: "i", prompt: "p", tools, choice: "any" as const, turns: [] };
  for (const bad of [[use("write_files", "text")], [use("write_files", {}, "")], [use("other")], [{ text: "thinking" }]]) {
    await assert.rejects(bedrock(bad)(ask), (e) => e instanceof ModelCallError && e.usage?.tokens === 1500 && e.usage.costUsd > 0, JSON.stringify(bad));
  }
  await assert.rejects(bedrock([use("other")])({ intentId: "i", prompt: "p" }), (e) => e instanceof ModelCallError && e.usage?.tokens === 1500);
});

test("[J-264#3] another error, or an agent's own words like it, is no such call", () => {
  const run = { runId: workflowRunId(ENV, "implementation"), traces: [] };
  const content = (error: string) => ({ runId: run.runId, intents: [{ intentId: "i", prompt: "p", calls: [{ offered: [], choice: null, images: [], newTurns: [], error }] }] }) as RunContent;
  for (const e of ["Bedrock refused the call: throttled", `it said: Bedrock's reply called "x", which was not offered`]) assert.deepEqual(outsideCalls(run, content(e)), []);
});
