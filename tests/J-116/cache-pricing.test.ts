// J-116 (PRD-001, ADR-0034 points 1 and 5): the meter prices every token Bedrock reports, cached ones included.
// Contract:
//   src/console/spend.ts PRICES_PER_MTOK[model] gains cacheWrite and cacheRead, USD per million tokens; for
//     us.anthropic.claude-sonnet-4-6 they are 4.125 and 0.33 (1.25 and 0.1 times its 3.3 input price).
//     costUsd(modelId, inputTokens, outputTokens, cache?: { readTokens, writeTokens }) prices all four; without
//     cache it is priced as before.
//   src/run/bedrock-cli.ts: a reply's tokens are inputTokens + cacheReadInputTokens + cacheWriteInputTokens +
//     outputTokens, and its cost prices all four. A missing cache count is zero; one present that is not a count
//     (a number, 0 or more) is an error. The response carries cacheReadTokens when the reply read from the cache.
//   src/product-owner/propose-run.ts meteredCall sums cacheReadTokens into its usage, which has the field only once a
//     call read from the cache.
//   src/build-job/build-cli.ts's log line shows "<n> read from cache" beside the tokens.
// No network: the AWS CLI is faked. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { bedrockCliModel } from "../../src/run/bedrock-cli.ts";
import { PRICES_PER_MTOK, costUsd } from "../../src/console/spend.ts";
import { meteredCall } from "../../src/product-owner/propose-run.ts";
import { FILES_TOOL, READ_FILES_TOOL } from "../../src/build-job/build-job.ts";

const MODEL = "us.anthropic.claude-sonnet-4-6";
const FILES = { files: [{ path: "src/a.ts", content: "export const a = 1;\n" }] };
const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-12, `${a} is not ${b}`);

function call(usage: unknown) {
  const reply = { output: { message: { role: "assistant", content: [{ toolUse: { toolUseId: "w", name: "write_files", input: FILES } }] } }, stopReason: "tool_use", usage };
  const exec = () => ({ status: 0, stdout: JSON.stringify(reply), stderr: "" });
  return bedrockCliModel({ modelId: MODEL, region: "us-east-1", maxTokens: 32000, exec })(
    { intentId: "i", prompt: "the brief", tools: [FILES_TOOL, READ_FILES_TOOL], choice: "any", turns: [] });
}

test("the price table has Sonnet 4.6's cache write and read prices", () => {
  assert.deepEqual(PRICES_PER_MTOK[MODEL], { input: 3.3, output: 16.5, cacheWrite: 4.125, cacheRead: 0.33 });
});

test("costUsd prices input, cache writes, cache reads and output each at its own price", () => {
  close(costUsd(MODEL, 1000, 500, { readTokens: 50_000, writeTokens: 2000 }), (1000 * 3.3 + 2000 * 4.125 + 50_000 * 0.33 + 500 * 16.5) / 1e6);
  close(costUsd(MODEL, 1000, 500), (1000 * 3.3 + 500 * 16.5) / 1e6);
  close(costUsd(MODEL, 1000, 500, { readTokens: 0, writeTokens: 0 }), costUsd(MODEL, 1000, 500));
  close(costUsd(`arn:aws:bedrock:us-east-1:123456789012:inference-profile/${MODEL}`, 0, 0, { readTokens: 1_000_000, writeTokens: 0 }), 0.33);
  close(costUsd(MODEL, 0, 0, { readTokens: 0, writeTokens: 1_000_000 }), 4.125);
  assert.throws(() => costUsd("some.other-model", 1, 1, { readTokens: 1, writeTokens: 1 }), /no price/);
});

test("a reply with cached tokens counts all of them and costs what the price table says", async () => {
  const r = await call({ inputTokens: 1000, outputTokens: 500, cacheWriteInputTokens: 2000, cacheReadInputTokens: 50_000, totalTokens: 53_500 });
  assert.equal(r.tokens, 53_500);
  close(r.costUsd, costUsd(MODEL, 1000, 500, { readTokens: 50_000, writeTokens: 2000 }));
  close(r.costUsd, 0.0363);
  assert.equal(r.cacheReadTokens, 50_000);
});

test("a reply with no cache counts is priced as before and reports no cache read", async () => {
  const r = await call({ inputTokens: 1000, outputTokens: 500, totalTokens: 1500 });
  assert.equal(r.tokens, 1500);
  close(r.costUsd, costUsd(MODEL, 1000, 500));
  assert.equal(r.cacheReadTokens, undefined);
  const w = await call({ inputTokens: 1000, outputTokens: 500, cacheWriteInputTokens: 3000, cacheReadInputTokens: 0 });
  assert.equal(w.tokens, 4500);
  close(w.costUsd, costUsd(MODEL, 1000, 500, { readTokens: 0, writeTokens: 3000 }));
  assert.equal(w.cacheReadTokens, undefined, "a write alone read nothing");
});

test("a cache count that is present but not a count is an error", async () => {
  for (const bad of [{ cacheReadInputTokens: "50000" }, { cacheWriteInputTokens: null }, { cacheReadInputTokens: Number.NaN }, { cacheWriteInputTokens: -1 }]) {
    await assert.rejects(call({ inputTokens: 1000, outputTokens: 500, ...bad }), /usage/, JSON.stringify(bad));
  }
});

test("the run's meter sums the tokens read from cache, and has the field only once a call read from it", async () => {
  const replies = [
    { output: "", tokens: 1500, costUsd: 0.01 },
    { output: "", tokens: 40_000, costUsd: 0.02, cacheReadTokens: 30_000 },
    { output: "", tokens: 50_000, costUsd: 0.03, cacheReadTokens: 45_000 },
  ];
  let i = 0;
  const m = meteredCall(async () => replies[i++]!, { calls: 10, tokens: 1e9, costUsd: 100, deadline: new Date(8.64e15) }, () => new Date(0));
  await m.call({ intentId: "i", prompt: "p" });
  assert.deepEqual({ ...m.usage }, { calls: 1, tokens: 1500, costUsd: 0.01 });
  await m.call({ intentId: "i", prompt: "p" });
  await m.call({ intentId: "i", prompt: "p" });
  assert.deepEqual({ ...m.usage }, { calls: 3, tokens: 91_500, costUsd: 0.06, cacheReadTokens: 75_000 });
});

test("the build's log line shows the tokens read from cache", () => {
  const cli = readFileSync(new URL("../../src/build-job/build-cli.ts", import.meta.url), "utf8");
  assert.match(cli, /\$\{result\.usage\.cacheReadTokens \?\? 0\} read from cache/);
});
