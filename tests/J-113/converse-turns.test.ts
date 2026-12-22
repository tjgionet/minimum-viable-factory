// J-113 (ADR-0031 point 6): the model layer holds a tool-use conversation of several turns. Contract:
//   src/run/bedrock-cli.ts bedrockCliModel({ ..., tool?, exec }) -> Model. A request with tools is sent with exactly
//     those tools (each with strict: true when it asks for it) and toolChoice { any: {} } for choice "any", or
//     { tool: { name } } for a tool's name. Its messages are the prompt (and images) as the user's first message,
//     then for each turn the assistant's tool calls ({ toolUse: { toolUseId, name, input } }) and the user's answers
//     ({ toolResult: { toolUseId, content: [{ text }], status: "error" when the answer is an error } }).
//     Its reply must stop with tool_use; calls are every toolUse in it, in order, as { id, name, input }, each naming
//     one of the request's tools and with an object for input (a list or object field sent as JSON text is decoded,
//     as for the forced tool). output is "". A request with no tools is sent and read as before (J-106, J-109).
// No network: the AWS CLI is faked. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { bedrockCliModel } from "../../src/run/bedrock-cli.ts";
import { FILES_TOOL, READ_FILES_TOOL } from "../../src/build-job/build-job.ts";

const MODEL = "us.anthropic.claude-sonnet-4-6";
const usage = { inputTokens: 1000, outputTokens: 500, totalTokens: 1500 };
const FILES = { files: [{ path: "src/a.ts", content: "export const a = 1;\n" }] };

function aws(reply: unknown) {
  const requests: any[] = [];
  return { requests, exec: (_args: string[], request: string) => { requests.push(JSON.parse(request)); return { status: 0, stdout: JSON.stringify(reply), stderr: "" }; } };
}
const reply = (content: unknown[], stopReason = "tool_use") => ({ output: { message: { role: "assistant", content } }, stopReason, usage });
const model = (a: ReturnType<typeof aws>) => bedrockCliModel({ modelId: MODEL, region: "us-east-1", maxTokens: 32000, tool: FILES_TOOL, exec: a.exec });
const TOOLS = [FILES_TOOL, READ_FILES_TOOL];
// ADR-0034 (J-116) adds Bedrock cache points to a conversation's user messages; where they go is J-116's to test.
// This test checks the turns' shape, so it compares the messages without them.
const withoutCachePoints = (messages: any[]) =>
  messages.map((m) => ({ ...m, content: m.content.filter((b: any) => b.cachePoint === undefined) }));

test("a request with tools offers exactly those tools and the choice asked for", async () => {
  for (const [choice, expected] of [["any", { any: {} }], ["write_files", { tool: { name: "write_files" } }]] as const) {
    const a = aws(reply([{ toolUse: { toolUseId: "t1", name: "write_files", input: FILES } }]));
    await model(a)({ intentId: "i", prompt: "p", tools: TOOLS, choice, turns: [] });
    const req = a.requests[0];
    assert.deepEqual(req.toolConfig.tools, [
      { toolSpec: { name: "write_files", description: FILES_TOOL.description, inputSchema: { json: FILES_TOOL.schema }, strict: true } },
      { toolSpec: { name: "read_files", description: READ_FILES_TOOL.description, inputSchema: { json: READ_FILES_TOOL.schema }, strict: true } },
    ]);
    assert.deepEqual(req.toolConfig.toolChoice, expected);
  }
});

test("earlier turns are sent as the assistant's tool calls and the user's answers, in order", async () => {
  const a = aws(reply([{ toolUse: { toolUseId: "t3", name: "write_files", input: FILES } }]));
  await model(a)({
    intentId: "i", prompt: "the brief", tools: TOOLS, choice: "any",
    turns: [
      { calls: [{ id: "t1", name: "read_files", input: { paths: ["src/a.ts"] } }], results: [{ id: "t1", text: "src/a.ts\n\nA" }] },
      { calls: [{ id: "t2", name: "read_files", input: { paths: ["x"] } }, { id: "t2b", name: "run_shell", input: {} }],
        results: [{ id: "t2", text: "refused x", error: true }, { id: "t2b", text: "no such tool", error: true }] },
    ],
  });
  assert.deepEqual(withoutCachePoints(a.requests[0].messages), [
    { role: "user", content: [{ text: "the brief" }] },
    { role: "assistant", content: [{ toolUse: { toolUseId: "t1", name: "read_files", input: { paths: ["src/a.ts"] } } }] },
    { role: "user", content: [{ toolResult: { toolUseId: "t1", content: [{ text: "src/a.ts\n\nA" }] } }] },
    { role: "assistant", content: [
      { toolUse: { toolUseId: "t2", name: "read_files", input: { paths: ["x"] } } },
      { toolUse: { toolUseId: "t2b", name: "run_shell", input: {} } },
    ] },
    { role: "user", content: [
      { toolResult: { toolUseId: "t2", content: [{ text: "refused x" }], status: "error" } },
      { toolResult: { toolUseId: "t2b", content: [{ text: "no such tool" }], status: "error" } },
    ] },
  ]);
});

test("every tool call of the reply is returned, in order, with prose beside them ignored", async () => {
  const a = aws(reply([
    { text: "Let me read the tests first." },
    { toolUse: { toolUseId: "t1", name: "read_files", input: { paths: ["tests/J-2/a.spec.ts"] } } },
    { toolUse: { toolUseId: "t2", name: "read_files", input: { paths: "[\"src/b.ts\"]" } } },
  ]));
  const r = await model(a)({ intentId: "i", prompt: "p", tools: TOOLS, choice: "any", turns: [] });
  assert.deepEqual(r.calls, [
    { id: "t1", name: "read_files", input: { paths: ["tests/J-2/a.spec.ts"] } },
    { id: "t2", name: "read_files", input: { paths: ["src/b.ts"] } },
  ]);
  assert.equal(r.output, "");
  assert.equal(r.tokens, 1500);
});

test("no call, a tool not offered, input that is not an object, or a reply cut off is an error", async () => {
  for (const bad of [
    reply([{ text: "done" }], "end_turn"),
    reply([{ text: "thinking" }]),
    reply([{ toolUse: { toolUseId: "t1", name: "run_shell", input: {} } }]),
    reply([{ toolUse: { toolUseId: "t1", name: "read_files", input: "src/a.ts" } }]),
    reply([{ toolUse: { toolUseId: "t1", name: "write_files", input: FILES } }], "max_tokens"),
  ]) {
    await assert.rejects(model(aws(bad))({ intentId: "i", prompt: "p", tools: TOOLS, choice: "any", turns: [] }), JSON.stringify(bad).slice(0, 80));
  }
});

test("a request with no tools uses the model's forced tool, exactly as before", async () => {
  const a = aws(reply([{ toolUse: { toolUseId: "t1", name: "write_files", input: FILES } }]));
  const r = await model(a)({ intentId: "i", prompt: "p" });
  assert.deepEqual(a.requests[0].toolConfig.toolChoice, { tool: { name: "write_files" } });
  assert.equal(a.requests[0].toolConfig.tools.length, 1);
  assert.deepEqual(JSON.parse(r.output), FILES);
  assert.equal(r.calls, undefined);
});
