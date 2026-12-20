// A build stage's model answers through one forced tool, write_files, whose input is the stage's files, so the reply is
// structured data with no prose around it. Live run 50520778614: J-2's implementation reply began "Looking at the
// tests, I need to: ..." before its JSON and was refused, twice. The tool's input is handed to the same strict parser
// (parseFilesOutput), so nothing is trusted that was not before.
// Locked once merged: an implementation pull request may not change it (ADR-0005).
//
// Implementation: src/run/bedrock-cli.ts bedrockCliModel({ ..., tool }), src/build-job/build-job.ts FILES_TOOL,
// src/build-job/build-cli.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { bedrockCliModel } from "../../src/run/bedrock-cli.ts";
import { FILES_TOOL, parseFilesOutput } from "../../src/build-job/build-job.ts";

const MODEL = "us.anthropic.claude-sonnet-4-6";
const FILES = { files: [{ path: "src/a.ts", content: "export const a = 1;\n" }] };
const usage = { inputTokens: 1000, outputTokens: 2000, totalTokens: 3000 };

function aws(reply: unknown) {
  const requests: any[] = [];
  return { requests, exec: (_args: string[], request: string) => { requests.push(JSON.parse(request)); return { status: 0, stdout: JSON.stringify(reply), stderr: "" }; } };
}
const toolReply = (content: unknown[], stopReason = "tool_use") => ({ output: { message: { role: "assistant", content } }, stopReason, usage });

test("the build stages' tool takes exactly a list of files, each a path and its whole content", () => {
  assert.equal(FILES_TOOL.name, "write_files");
  assert.ok(FILES_TOOL.description.length > 0);
  const s = FILES_TOOL.schema as any;
  assert.equal(s.type, "object");
  assert.deepEqual(s.required, ["files"]);
  assert.equal(s.additionalProperties, false);
  assert.equal(s.properties.files.type, "array");
  const item = s.properties.files.items;
  assert.deepEqual([...item.required].sort(), ["content", "path"]);
  assert.equal(item.additionalProperties, false);
  assert.equal(item.properties.path.type, "string");
  assert.equal(item.properties.content.type, "string");
});

test("with a tool, the request offers only that tool and forces the model to call it", async () => {
  const a = aws(toolReply([{ toolUse: { toolUseId: "t1", name: "write_files", input: FILES } }]));
  const model = bedrockCliModel({ modelId: MODEL, region: "us-east-1", maxTokens: 32000, tool: FILES_TOOL, exec: a.exec });
  const r = await model({ intentId: "i", prompt: "p" });
  const req = a.requests[0];
  assert.deepEqual(req.toolConfig.tools, [{ toolSpec: { name: "write_files", description: FILES_TOOL.description, inputSchema: { json: FILES_TOOL.schema }, strict: true } }]);
  assert.deepEqual(req.toolConfig.toolChoice, { tool: { name: "write_files" } });
  assert.deepEqual(JSON.parse(r.output), FILES, "the output is the tool's input, as JSON");
  assert.deepEqual(parseFilesOutput(r.output), { ok: true, files: FILES.files }, "and the strict parser reads it");
  assert.equal(r.tokens, 3000);
});

test("a tool reply with prose beside the call is still read from the call alone", async () => {
  const a = aws(toolReply([{ text: "Looking at the tests, I need to..." }, { toolUse: { toolUseId: "t1", name: "write_files", input: FILES } }]));
  const r = await bedrockCliModel({ modelId: MODEL, region: "us-east-1", maxTokens: 100, tool: FILES_TOOL, exec: a.exec })({ intentId: "i", prompt: "p" });
  assert.deepEqual(JSON.parse(r.output), FILES);
});

test("no call, another tool, two calls, or a reply cut off is an error, not an output", async () => {
  for (const reply of [
    toolReply([{ text: "{\"files\":[]}" }], "end_turn"),
    toolReply([{ toolUse: { toolUseId: "t1", name: "other_tool", input: FILES } }]),
    toolReply([{ toolUse: { toolUseId: "t1", name: "write_files", input: FILES } }, { toolUse: { toolUseId: "t2", name: "write_files", input: FILES } }]),
    toolReply([{ toolUse: { toolUseId: "t1", name: "write_files", input: FILES } }], "max_tokens"),
    toolReply([{ toolUse: { toolUseId: "t1", name: "write_files", input: "not an object" } }]),
  ]) {
    const a = aws(reply);
    await assert.rejects(bedrockCliModel({ modelId: MODEL, region: "us-east-1", maxTokens: 100, tool: FILES_TOOL, exec: a.exec })({ intentId: "i", prompt: "p" }), JSON.stringify(reply).slice(0, 80));
  }
});

test("without a tool, the request and the reply are read as before", async () => {
  const a = aws(toolReply([{ text: "hello" }], "end_turn"));
  const r = await bedrockCliModel({ modelId: MODEL, region: "us-east-1", maxTokens: 100, exec: a.exec })({ intentId: "i", prompt: "p" });
  assert.equal(r.output, "hello");
  assert.equal(a.requests[0].toolConfig, undefined);
});

test("both build stages call the model through the files tool", () => {
  const cli = readFileSync("src/build-job/build-cli.ts", "utf8");
  assert.match(cli, /bedrockCliModel\(\{[^}]*tool: FILES_TOOL/);
});
