// J-116 (PRD-001, ADR-0034 points 2 and 3): a conversation's requests mark Bedrock cache points; single calls do not.
// Contract: src/run/bedrock-cli.ts bedrockCliModel({ ..., tool?, exec }) -> Model.
//   A request that offers tools with choice "any" (or no choice) is one turn of a conversation. The last content
//   block of its last user message is followed by { cachePoint: { type: "default" } }, and so is the last block of
//   the user message before it, if there is one. No other message carries one, and none appears in system or tools.
//   A request that offers tools but forces one by name (the builder's last turn), a request with only the model's
//   own forced tool, and a request with no tool carry no cache point anywhere.
// No network: the AWS CLI is faked. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { bedrockCliModel } from "../../src/run/bedrock-cli.ts";
import { FILES_TOOL, READ_FILES_TOOL } from "../../src/build-job/build-job.ts";

const MODEL = "us.anthropic.claude-sonnet-4-6";
const CACHE = { cachePoint: { type: "default" } };
const usage = { inputTokens: 1000, outputTokens: 500, totalTokens: 1500 };
const FILES = { files: [{ path: "src/a.ts", content: "export const a = 1;\n" }] };
const TOOLS = [FILES_TOOL, READ_FILES_TOOL];

function aws(reply: unknown) {
  const requests: any[] = [];
  return { requests, exec: (_args: string[], request: string) => { requests.push(JSON.parse(request)); return { status: 0, stdout: JSON.stringify(reply), stderr: "" }; } };
}
const toolReply = { output: { message: { role: "assistant", content: [{ toolUse: { toolUseId: "w", name: "write_files", input: FILES } }] } }, stopReason: "tool_use", usage };
const textReply = { output: { message: { role: "assistant", content: [{ text: "hello" }] } }, stopReason: "end_turn", usage };

const readTurn = (n: number) => ({
  calls: [{ id: `t${n}`, name: "read_files", input: { paths: [`src/f${n}.ts`] } }],
  results: [{ id: `t${n}`, text: `src/f${n}.ts\n\ncontent ${n}` }],
});
const turns = (n: number) => Array.from({ length: n }, (_, i) => readTurn(i + 1));

/** Each message's index paired with how many cache points it carries, and whether each is its last block. */
function points(req: any): { at: number; last: boolean }[] {
  const out: { at: number; last: boolean }[] = [];
  req.messages.forEach((m: any, i: number) => m.content.forEach((b: any, k: number) => {
    if (b.cachePoint !== undefined) out.push({ at: i, last: k === m.content.length - 1 });
  }));
  return out;
}
const anywhere = (req: any) => JSON.stringify(req).includes("cachePoint");

test("the first turn caches the brief: one cache point, after the prompt's last block", async () => {
  const a = aws(toolReply);
  await bedrockCliModel({ modelId: MODEL, region: "us-east-1", maxTokens: 32000, tool: FILES_TOOL, exec: a.exec })(
    { intentId: "i", prompt: "the brief", tools: TOOLS, choice: "any", turns: [] });
  const req = a.requests[0];
  assert.deepEqual(req.messages, [{ role: "user", content: [{ text: "the brief" }, CACHE] }]);
  assert.equal(JSON.stringify(req.toolConfig).includes("cachePoint"), false);
  assert.equal(req.system === undefined || !JSON.stringify(req.system).includes("cachePoint"), true);
});

test("the second turn reads the first turn's cache and writes its own: points after both user messages", async () => {
  const a = aws(toolReply);
  await bedrockCliModel({ modelId: MODEL, region: "us-east-1", maxTokens: 32000, exec: a.exec })(
    { intentId: "i", prompt: "the brief", tools: TOOLS, choice: "any", turns: turns(1) });
  const req = a.requests[0];
  assert.deepEqual(points(req), [{ at: 0, last: true }, { at: 2, last: true }]);
  assert.deepEqual(req.messages[0].content, [{ text: "the brief" }, CACHE]);
  assert.deepEqual(req.messages[2].content, [{ toolResult: { toolUseId: "t1", content: [{ text: "src/f1.ts\n\ncontent 1" }] } }, CACHE]);
  assert.equal(JSON.stringify(req.messages[1]).includes("cachePoint"), false, "assistant messages carry none");
});

test("later turns keep exactly two cache points, on the last two user messages", async () => {
  for (const n of [2, 3, 5]) {
    const a = aws(toolReply);
    await bedrockCliModel({ modelId: MODEL, region: "us-east-1", maxTokens: 32000, exec: a.exec })(
      { intentId: "i", prompt: "the brief", tools: TOOLS, choice: "any", turns: turns(n) });
    const req = a.requests[0];
    assert.equal(req.messages.length, 1 + 2 * n);
    assert.deepEqual(points(req), [{ at: 2 * n - 2, last: true }, { at: 2 * n, last: true }], `${n} turns`);
  }
});

test("a turn with several answers puts its cache point after the last answer", async () => {
  const a = aws(toolReply);
  await bedrockCliModel({ modelId: MODEL, region: "us-east-1", maxTokens: 32000, exec: a.exec })({
    intentId: "i", prompt: "the brief", tools: TOOLS, turns: [{
      calls: [{ id: "a", name: "read_files", input: { paths: ["x"] } }, { id: "b", name: "read_files", input: { paths: ["y"] } }],
      results: [{ id: "a", text: "x" }, { id: "b", text: "refused y", error: true }],
    }],
  });
  const last = a.requests[0].messages[2].content;
  assert.equal(last.length, 3);
  assert.deepEqual(last[2], CACHE);
  assert.equal(last[1].toolResult.toolUseId, "b");
  assert.deepEqual(points(a.requests[0]), [{ at: 0, last: true }, { at: 2, last: true }], "no choice is the same as any");
});

test("images stay before the brief's cache point", async () => {
  const a = aws(toolReply);
  await bedrockCliModel({ modelId: MODEL, region: "us-east-1", maxTokens: 32000, exec: a.exec })({
    intentId: "i", prompt: "the brief", tools: TOOLS, choice: "any", turns: [],
    images: [{ format: "png", bytes: new Uint8Array([1, 2, 3]) }],
  });
  const content = a.requests[0].messages[0].content;
  assert.equal(content.length, 3);
  assert.equal(content[1].image.format, "png");
  assert.deepEqual(content[2], CACHE);
});

test("the builder's last turn, which forces write_files, carries no cache point", async () => {
  const a = aws(toolReply);
  await bedrockCliModel({ modelId: MODEL, region: "us-east-1", maxTokens: 32000, exec: a.exec })(
    { intentId: "i", prompt: "the brief", tools: TOOLS, choice: "write_files", turns: turns(5) });
  assert.equal(anywhere(a.requests[0]), false);
});

test("single calls carry no cache point: the model's own forced tool, or no tool", async () => {
  const forced = aws(toolReply);
  await bedrockCliModel({ modelId: MODEL, region: "us-east-1", maxTokens: 32000, tool: FILES_TOOL, exec: forced.exec })(
    { intentId: "i", prompt: "review these jobs" });
  assert.equal(anywhere(forced.requests[0]), false);
  const plain = aws(textReply);
  await bedrockCliModel({ modelId: MODEL, region: "us-east-1", maxTokens: 32000, exec: plain.exec })(
    { intentId: "i", prompt: "hello", images: [{ format: "png", bytes: new Uint8Array([1]) }] });
  assert.equal(anywhere(plain.requests[0]), false);
});
