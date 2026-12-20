// The build stages' tool is strict: the model's tool input then matches the tool's JSON Schema ("Setting strict: true
// on a tool definition guarantees Claude's tool inputs match your JSON Schema", Claude's strict tool use docs, listed
// as stable on Amazon Bedrock). Live runs 50562692351 and 50565116625: J-5's tests stage sent files as a string that
// was not even valid JSON, twice ($0.25). A tool that does not ask for strict is sent as before.
// Locked once merged: an implementation pull request may not change it (ADR-0005).
//
// Implementation: src/run/bedrock-cli.ts ForcedTool.strict, src/build-job/build-job.ts FILES_TOOL.
import { test } from "node:test";
import assert from "node:assert/strict";
import { bedrockCliModel } from "../../src/run/bedrock-cli.ts";
import { FILES_TOOL } from "../../src/build-job/build-job.ts";

const MODEL = "us.anthropic.claude-sonnet-4-6";
const usage = { inputTokens: 1000, outputTokens: 2000, totalTokens: 3000 };
const reply = { output: { message: { role: "assistant", content: [{ toolUse: { toolUseId: "t1", name: "write_files", input: { files: [] } } }] } }, stopReason: "tool_use", usage };
async function requestFor(tool: any) {
  const requests: any[] = [];
  const exec = (_a: string[], r: string) => { requests.push(JSON.parse(r)); return { status: 0, stdout: JSON.stringify(reply), stderr: "" }; };
  await bedrockCliModel({ modelId: MODEL, region: "us-east-1", maxTokens: 100, tool, exec })({ intentId: "i", prompt: "p" });
  return requests[0];
}

test("the build stages' tool asks for strict tool use, and every object in its schema allows no other keys", () => {
  assert.equal((FILES_TOOL as any).strict, true);
  const s = FILES_TOOL.schema as any;
  assert.equal(s.additionalProperties, false);
  assert.equal(s.properties.files.items.additionalProperties, false);
});

test("a strict tool is sent with strict: true in its tool spec", async () => {
  const req = await requestFor(FILES_TOOL);
  assert.equal(req.toolConfig.tools.length, 1);
  assert.equal(req.toolConfig.tools[0].toolSpec.strict, true);
  assert.equal(req.toolConfig.tools[0].toolSpec.name, "write_files");
});

test("a tool that does not ask for strict is sent without it", async () => {
  const { strict: _s, ...loose } = FILES_TOOL as any;
  const req = await requestFor(loose);
  assert.equal("strict" in req.toolConfig.tools[0].toolSpec, false);
});
