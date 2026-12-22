// J-109 (ADR-0026): the design reviewer answers through a forced, strict tool, record_findings, as the build stages
// do (tests/J-106/strict-tool.test.ts): its answer is then JSON that matches the schema, never prose. Code still checks
// it (src/reviewer/design-review.ts checkDesignOutput). The first live run that reached the model (2026-12-20) was
// refused at J-5 because its answer was not one JSON object, losing the three reviews before it.
//   src/reviewer/design-review.ts DESIGN_TOOL: { name: "record_findings", description, strict: true, schema }
// No network calls: the AWS CLI is faked. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkDesignOutput, DESIGN_TOOL } from "../../src/reviewer/design-review.ts";
import { bedrockCliModel } from "../../src/run/bedrock-cli.ts";

test("the tool is strict, and its schema is exactly the findings the code accepts", () => {
  assert.equal(DESIGN_TOOL.name, "record_findings");
  assert.equal(DESIGN_TOOL.strict, true);
  assert.deepEqual(DESIGN_TOOL.schema, {
    type: "object",
    properties: {
      findings: {
        type: "array",
        items: { type: "object", properties: { what: { type: "string" }, why: { type: "string" } }, required: ["what", "why"], additionalProperties: false },
      },
    },
    required: ["findings"],
    additionalProperties: false,
  });
});

test("with the tool, the model's tool input is the answer the code checks", async () => {
  const input = { findings: [{ what: "The O is pale", why: "A child may not see it" }] };
  const reply = { output: { message: { role: "assistant", content: [{ toolUse: { toolUseId: "t", name: "record_findings", input } }] } }, stopReason: "tool_use", usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 } };
  const sent: any[] = [];
  const model = bedrockCliModel({ modelId: "us.anthropic.claude-sonnet-4-6", region: "us-east-1", maxTokens: 100, tool: DESIGN_TOOL,
    exec: (_a, r) => { sent.push(JSON.parse(r)); return { status: 0, stdout: JSON.stringify(reply), stderr: "" }; } });
  const r = await model({ intentId: "i", prompt: "p" });
  assert.deepEqual(sent[0].toolConfig.toolChoice, { tool: { name: "record_findings" } });
  assert.equal(sent[0].toolConfig.tools[0].toolSpec.strict, true);
  assert.deepEqual(checkDesignOutput(r.output, "J-5"), { ok: true, findings: [{ job: "J-5", what: "The O is pale", why: "A child may not see it" }] });
});
