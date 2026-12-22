// J-121 (ADR-0038): a tool's result may carry images, which Converse accepts in a toolResult's content.
//   src/run/run.ts ToolTurn results: { id, text, error?, images?: [{ format: "png", bytes }] }
//   src/run/bedrock-cli.ts: a result's content is its text, then one image block per image, in order, bytes as base64.
// No network calls: the AWS CLI is faked. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { bedrockCliModel } from "../../src/run/bedrock-cli.ts";

const TOOL = { name: "view_screenshots", description: "look", schema: { type: "object", properties: { names: { type: "array", items: { type: "string" } } }, required: ["names"] } };

test("a tool result's images follow its text, in order, as base64 image blocks", async () => {
  let sent: any;
  const model = bedrockCliModel({
    modelId: "us.anthropic.claude-sonnet-4-6", region: "us-east-1", maxTokens: 100,
    exec: (_args, request) => {
      sent = JSON.parse(request);
      return { status: 0, stderr: "", stdout: JSON.stringify({ stopReason: "tool_use", output: { message: { content: [{ toolUse: { toolUseId: "t2", name: TOOL.name, input: { names: [] } } }] } }, usage: { inputTokens: 10, outputTokens: 5 } }) };
    },
  });
  const a = new Uint8Array([1, 2, 3]);
  const b = new Uint8Array([4, 5]);
  await model({
    intentId: "i", prompt: "p", tools: [TOOL], choice: "any",
    turns: [{ calls: [{ id: "t1", name: TOOL.name, input: { names: ["x", "y"] } }], results: [{ id: "t1", text: "two", images: [{ format: "png", bytes: a }, { format: "png", bytes: b }] }] }],
  });
  const result = sent.messages[2].content[0].toolResult;
  assert.equal(result.toolUseId, "t1");
  assert.deepEqual(result.content, [
    { text: "two" },
    { image: { format: "png", source: { bytes: Buffer.from(a).toString("base64") } } },
    { image: { format: "png", source: { bytes: Buffer.from(b).toString("base64") } } },
  ]);
});

test("a result with no images is its text alone, as before", async () => {
  let sent: any;
  const model = bedrockCliModel({
    modelId: "us.anthropic.claude-sonnet-4-6", region: "us-east-1", maxTokens: 100,
    exec: (_args, request) => {
      sent = JSON.parse(request);
      return { status: 0, stderr: "", stdout: JSON.stringify({ stopReason: "tool_use", output: { message: { content: [{ toolUse: { toolUseId: "t2", name: TOOL.name, input: { names: [] } } }] } }, usage: { inputTokens: 10, outputTokens: 5 } }) };
    },
  });
  await model({ intentId: "i", prompt: "p", tools: [TOOL], choice: "any", turns: [{ calls: [{ id: "t1", name: TOOL.name, input: { names: [] } }], results: [{ id: "t1", text: "none", error: true }] }] });
  assert.deepEqual(sent.messages[2].content[0].toolResult.content, [{ text: "none" }]);
  assert.equal(sent.messages[2].content[0].toolResult.status, "error");
});
