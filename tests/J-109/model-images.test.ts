// J-109 (ADR-0026): the design reviewer shows the model screenshots. A model request may carry PNG images; the
// Bedrock call sends them after the prompt's text, in order, as Converse image blocks. A request with none is sent
// exactly as before.
//   src/run/run.ts  ModelRequest.images?: readonly { format: "png"; bytes: Uint8Array }[]
// No network calls: the AWS CLI is faked. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { bedrockCliModel } from "../../src/run/bedrock-cli.ts";
import { png } from "./fixture.ts";

const MODEL = "us.anthropic.claude-sonnet-4-6";
const reply = { output: { message: { role: "assistant", content: [{ text: "{}" }] } }, stopReason: "end_turn", usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 } };

function capture() {
  const requests: any[] = [];
  const exec = (_a: string[], input: string) => { requests.push(JSON.parse(input)); return { status: 0, stdout: JSON.stringify(reply), stderr: "" }; };
  return { requests, model: bedrockCliModel({ modelId: MODEL, region: "us-east-1", maxTokens: 100, exec }) };
}

test("images follow the prompt's text, in order, as PNG image blocks", async () => {
  const a = png(2, 2, [255, 0, 0]);
  const b = png(3, 1, [0, 0, 255]);
  const c = capture();
  await c.model({ intentId: "i", prompt: "look", images: [{ format: "png", bytes: a }, { format: "png", bytes: b }] });
  assert.deepEqual(c.requests[0].messages, [{ role: "user", content: [
    { text: "look" },
    { image: { format: "png", source: { bytes: Buffer.from(a).toString("base64") } } },
    { image: { format: "png", source: { bytes: Buffer.from(b).toString("base64") } } },
  ] }]);
});

test("a request with no images is sent exactly as before", async () => {
  const c = capture();
  await c.model({ intentId: "i", prompt: "p" });
  await c.model({ intentId: "i", prompt: "p", images: [] });
  for (const r of c.requests) assert.deepEqual(r.messages, [{ role: "user", content: [{ text: "p" }] }]);
});
