// J-245 (ADR-0057): the calls to Bedrock fit Claude Sonnet 5.6.
// It refuses a forced tool, thinks before every answer, and refuses a conversation whose earlier turns changed:
// https://platform.claude.com/docs/en/models/sonnet-5-6/migration-guide
// Contract: src/run/bedrock-cli.ts bedrockCliModel({ modelId, region, maxTokens, tool?, exec }); src/console/spend.ts costUsd.
import assert from "node:assert/strict";
import { test } from "node:test";
import { costUsd } from "../../src/console/spend.ts";
import { bedrockCliModel } from "../../src/run/bedrock-cli.ts";
import { ModelCallError, type ToolTurn } from "../../src/run/run.ts";

const NEW = "us.anthropic.claude-sonnet-5-6", OLD = "us.anthropic.claude-sonnet-4-6";
const schema = { type: "object", properties: { paths: { type: "array" } }, required: ["paths"] };
const READ = { name: "read_files", description: "Read files.", schema }, WRITE = { name: "write_files", description: "Write files.", schema };
const usage = { inputTokens: 1000, outputTokens: 100 };
const thought = (n: number) => ({ reasoningContent: { reasoningText: { text: "", signature: `signature ${n}` } } });
const call = (n: number, name = "read_files") => ({ toolUse: { toolUseId: `t${n}`, name, input: { paths: [`${n}.ts`] } } });
const reply = (stopReason: string, content: unknown[]) => ({ stopReason, output: { message: { role: "assistant", content } }, usage });

function bedrock(...replies: unknown[]) {
  const sent: any[] = [];
  return { sent, exec: (_: string[], request: string) => { sent.push(JSON.parse(request)); return { status: 0, stdout: JSON.stringify(replies[sent.length - 1]), stderr: "" }; } };
}
const make = (exec: any, modelId = NEW, more: object = {}) => bedrockCliModel({ modelId, region: "us-east-1", maxTokens: 8000, exec, ...more });
const answered = (calls: readonly { id: string }[]): ToolTurn => ({ calls: calls as ToolTurn["calls"], results: calls.map((c) => ({ id: c.id, text: `answer to ${c.id}` })) });
/** A request's messages without the cache points, which are no part of what the model reads. */
const read = (request: any) => request.messages.map((m: any) => ({ role: m.role, content: m.content.filter((c: any) => c.cachePoint === undefined) }));

test("no tool is forced: the request asks for it in words", async () => {
  const one = bedrock(reply("tool_use", [thought(1), call(1, "write_files")]));
  const r = await make(one.exec, NEW, { tool: WRITE })({ intentId: "i", prompt: "the brief" });
  assert.deepEqual(one.sent[0].toolConfig.toolChoice, { auto: {} });
  assert.match(JSON.stringify(one.sent[0].messages), /calling write_files/);
  assert.deepEqual(JSON.parse(r.output), { paths: ["1.ts"] });

  for (const choice of ["any", "write_files"]) {
    const b = bedrock(reply("tool_use", [call(1, "write_files")]));
    await make(b.exec)({ intentId: "i", prompt: "the brief", tools: [READ, WRITE], choice, turns: [] });
    assert.deepEqual(b.sent[0].toolConfig.toolChoice, { auto: {} }, choice);
    assert.match(JSON.stringify(b.sent[0].messages), /calling your tools/);
    assert.equal(/call write_files now/.test(JSON.stringify(b.sent[0].messages)), choice === "write_files");
  }
});

test("a conversation only grows: the model's turns go back as they came, and what was sent before is not changed", async () => {
  const replies = [
    reply("tool_use", [thought(1), { text: "Reading." }, call(1), call(2)]),
    reply("end_turn", [thought(2), { text: "I would rather explain." }]),
    reply("tool_use", [thought(3), call(3)]),
    reply("tool_use", [thought(4), call(4, "write_files")]),
  ];
  const b = bedrock(...replies), model = make(b.exec), turns: ToolTurn[] = [];
  // The third turn is told to write, and does not; so is the fourth (the design reviewer's correction works like this).
  for (const choice of ["any", "any", "write_files", "write_files"]) {
    const r = await model({ intentId: "i", prompt: "the brief", tools: [READ, WRITE], choice, turns: [...turns] });
    turns.push(answered(r.calls!));
  }
  for (const [n, request] of b.sent.entries()) {
    const messages = read(request);
    assert.equal(messages.length, 2 * n + 1);
    if (n > 0) assert.deepEqual(messages.slice(0, 2 * n - 1), read(b.sent[n - 1]), `request ${n + 1} begins with all of request ${n}`);
    for (let k = 0; k < n; k++) assert.deepEqual(messages[2 * k + 1].content, (replies[k] as any).output.message.content, `turn ${k + 1} goes back whole`);
  }
});

test("an answer in words is one more turn, paid for and asked again; no tool result is made up for it", async () => {
  const b = bedrock(reply("end_turn", [{ text: "All done." }]), reply("tool_use", [call(1, "write_files")])), model = make(b.exec);
  const first = await model({ intentId: "i", prompt: "p", tools: [READ, WRITE], choice: "any", turns: [] });
  assert.equal(first.calls?.length, 1);
  assert.ok(![READ.name, WRITE.name].includes(first.calls![0]!.name));
  assert.equal(first.costUsd, costUsd(NEW, 1000, 100));
  await model({ intentId: "i", prompt: "p", tools: [READ, WRITE], choice: "any", turns: [answered(first.calls!)] });
  const last = read(b.sent[1]).at(-1);
  assert.equal(JSON.stringify(last).includes("toolResult"), false);
  assert.match(JSON.stringify(last), /called no tool/);
});

test("with one tool and no conversation, an answer in words is an error that says what it cost", async () => {
  const b = bedrock(reply("end_turn", [{ text: "All done." }]));
  await assert.rejects(make(b.exec, NEW, { tool: WRITE })({ intentId: "i", prompt: "p" }), (e: unknown) => e instanceof ModelCallError && e.usage?.costUsd === costUsd(NEW, 1000, 100));
});

test("there is room to think beside the answer, and what a call may cost counts it", async () => {
  const b = bedrock(reply("end_turn", [thought(1), { text: "yes" }])), model = make(b.exec);
  assert.equal((await model({ intentId: "i", prompt: "p" })).output, "yes");
  const room = b.sent[0].inferenceConfig.maxTokens;
  assert.ok(room >= 8000 + 16000, `${room} tokens`);
  assert.ok(model.mostUsd!({ intentId: "i", prompt: "p" }) >= costUsd(NEW, 0, room));
});

test("its price is known: US$2 and US$10 per million tokens, a cache read at a twentieth, and 10 percent for the US profile", () => {
  const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`);
  near(costUsd(NEW, 1e6, 0), 2.2);
  near(costUsd(NEW, 0, 1e6), 11);
  near(costUsd(NEW, 0, 0, { readTokens: 1e6, writeTokens: 0 }), 0.11);
  near(costUsd(NEW, 0, 0, { readTokens: 0, writeTokens: 1e6 }), 2.75);
});

test("Sonnet 4.6 is asked as before", async () => {
  const b = bedrock(reply("tool_use", [call(1)]), reply("tool_use", [call(2, "write_files")])), model = make(b.exec, OLD);
  const r = await model({ intentId: "i", prompt: "p", tools: [READ, WRITE], choice: "any", turns: [] });
  await model({ intentId: "i", prompt: "p", tools: [READ, WRITE], choice: "write_files", turns: [answered(r.calls!)] });
  assert.deepEqual(b.sent.map((s) => s.toolConfig.toolChoice), [{ any: {} }, { tool: { name: "write_files" } }]);
  assert.deepEqual(b.sent.map((s) => s.inferenceConfig.maxTokens), [8000, 8000]);
  assert.deepEqual(read(b.sent[1]), [{ role: "user", content: [{ text: "p" }] }, { role: "assistant", content: [call(1)] }, { role: "user", content: [{ toolResult: { toolUseId: "t1", content: [{ text: "answer to t1" }] } }] }]);
});
