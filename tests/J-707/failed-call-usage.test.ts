// J-707 (kit SPEC E12, every call traced with its cost; E7, budgets): a model call that fails still counts what it
// cost. Live, two failed Bedrock calls left no cost anywhere: a read timeout (build-job run 50970036092) and a reply
// that hit its output limit (run 51057764153); the owner's budget had to carry a guessed margin.
//   src/run/run.ts  ModelCallError(message, usage?) where usage = { tokens, costUsd } when the provider reported it
//   src/run/bedrock-cli.ts  a reply that stops the wrong way (for example max_tokens) throws ModelCallError with the
//     reply's usage, priced as any reply; a refused or timed-out call throws ModelCallError with no usage.
//   src/product-owner/propose-run.ts  meteredCall(model, caps, now, log?): on ModelCallError it adds the usage when
//     there is one, or counts the call in usage.unpricedCalls when not, writes one line through log (default
//     console.error) — "Failed model call: 1 call(s), <n> tokens, $<x>" or "Failed model call: 1 call(s), cost unknown"
//     — and rethrows the error.
// No network calls: the AWS CLI and the model are faked. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { bedrockCliModel } from "../../src/run/bedrock-cli.ts";
import { ModelCallError, type Model } from "../../src/run/run.ts";
import { meteredCall } from "../../src/product-owner/propose-run.ts";

const MODEL = "us.anthropic.claude-sonnet-4-6";
const caps = () => ({ calls: 5, tokens: 1_000_000, costUsd: 5, deadline: new Date(Date.now() + 60_000) });
const TOOL = { name: "write_files", description: "d", schema: { type: "object" } };

test("a reply that stops at max_tokens throws with its usage, priced", async () => {
  const model = bedrockCliModel({ modelId: MODEL, region: "us-east-1", maxTokens: 100, tool: TOOL,
    exec: () => ({ status: 0, stderr: "", stdout: JSON.stringify({ stopReason: "max_tokens", output: { message: { content: [] } }, usage: { inputTokens: 1000, outputTokens: 32000 } }) }) });
  await assert.rejects(model({ intentId: "i", prompt: "p" }), (e: unknown) => {
    assert.ok(e instanceof ModelCallError);
    assert.match(e.message, /max_tokens/);
    assert.equal(e.usage?.tokens, 33000);
    assert.ok((e.usage?.costUsd ?? 0) > 0.4, `priced: ${e.usage?.costUsd}`);
    return true;
  });
});

test("a refused or timed-out call throws with no usage", async () => {
  const model = bedrockCliModel({ modelId: MODEL, region: "us-east-1", maxTokens: 100,
    exec: () => ({ status: 255, stdout: "", stderr: 'aws: [ERROR]: Read timeout on endpoint URL: "https://bedrock-runtime..."' }) });
  await assert.rejects(model({ intentId: "i", prompt: "p" }), (e: unknown) => e instanceof ModelCallError && e.usage === undefined && /Read timeout/.test(e.message));
});

test("the meter adds a failed call's usage, writes a cost line, and rethrows", async () => {
  const lines: string[] = [];
  const failing: Model = async () => { throw new ModelCallError("Bedrock's reply stopped with max_tokens", { tokens: 33000, costUsd: 0.483 }); };
  const m = meteredCall(failing, caps(), () => new Date(), (l) => lines.push(l));
  await assert.rejects(m.call({ intentId: "i", prompt: "p" }), ModelCallError);
  assert.deepEqual({ calls: m.usage.calls, tokens: m.usage.tokens, costUsd: m.usage.costUsd }, { calls: 1, tokens: 33000, costUsd: 0.483 });
  assert.equal(lines.length, 1);
  assert.match(lines[0]!, /^Failed model call: 1 call\(s\), 33000 tokens, \$0\.4830/);
});

test("a failed call with no usage is counted as unpriced, and the line says the cost is unknown", async () => {
  const lines: string[] = [];
  const failing: Model = async () => { throw new ModelCallError("Bedrock refused the call: Read timeout"); };
  const m = meteredCall(failing, caps(), () => new Date(), (l) => lines.push(l));
  await assert.rejects(m.call({ intentId: "i", prompt: "p" }), ModelCallError);
  assert.equal(m.usage.calls, 1);
  assert.equal(m.usage.unpricedCalls, 1);
  assert.match(lines[0]!, /^Failed model call: 1 call\(s\), cost unknown/);
});

test("other errors pass through the meter untouched", async () => {
  const lines: string[] = [];
  const m = meteredCall(async () => { throw new Error("boom"); }, caps(), () => new Date(), (l) => lines.push(l));
  await assert.rejects(m.call({ intentId: "i", prompt: "p" }), /boom/);
  assert.deepEqual(lines, []);
});
