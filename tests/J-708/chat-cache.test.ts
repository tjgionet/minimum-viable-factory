// J-708 (PRD-007, ADR-0034 point 4): the console chat uses a 1-hour prompt cache, and its meter prices cached tokens.
// Contract:
//   src/console/chat.ts chat(...): every model input's last user message, and the user message before it if there is
//     one, ends with { cachePoint: { type: "default", ttl: "1h" } }. No other message, nor system or toolConfig,
//     carries one, and the draft's saved conversation carries none.
//   src/console/spend.ts costUsd(modelId, input, output, { readTokens, writeTokens, ttl: "1h" }) prices the writes at
//     2 times the input price (1.25 times without ttl, as J-116 tests).
//   meteredModel(...) reads cacheReadInputTokens and cacheWriteInputTokens from the stream's usage: the day's tokens add
//     all four counts, and the call's log line has cacheReadTokens and cacheWriteTokens (0 when absent) and a cost that
//     prices them, writes at the 1-hour price.
// No network or AWS calls: the model, the meter and the drafts table are faked. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { chat } from "../../src/console/chat.ts";
import { PRICES_PER_MTOK, costUsd, dayOf, meteredModel } from "../../src/console/spend.ts";

const MODEL = "us.anthropic.claude-sonnet-4-6";
const T0 = new Date("2026-12-21T12:00:00Z");
const CACHE = { cachePoint: { type: "default", ttl: "1h" } };
const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-12, `${a} is not ${b}`);

type Event = Record<string, any>;
const text = (t: string): Event => ({ contentBlockDelta: { contentBlockIndex: 0, delta: { text: t } } });
const stop = (reason = "end_turn"): Event => ({ messageStop: { stopReason: reason } });
const draftCall = (id: string): Event[] => [
  { contentBlockStart: { contentBlockIndex: 1, start: { toolUse: { toolUseId: id, name: "write_draft" } } } },
  { contentBlockDelta: { contentBlockIndex: 1, delta: { toolUse: { input: JSON.stringify({ path: "outcomes/x.md", content: "# X\n" }) } } } },
  { contentBlockStop: { contentBlockIndex: 1 } },
];

function scripted(turns: Event[][]) {
  const inputs: any[] = [];
  const model = (input: any) => {
    inputs.push(structuredClone(input));
    const events = turns[inputs.length - 1] ?? [text("(no more turns)"), stop()];
    return (async function* () { for (const e of events) yield e; })();
  };
  return { inputs, model };
}
function memoryDrafts(initial?: any) {
  const rows = new Map<string, any>();
  if (initial) rows.set(initial.id, structuredClone(initial));
  return { rows, async get(id: string) { const d = rows.get(id); return d === undefined ? undefined : structuredClone(d); }, async put(d: any) { rows.set(d.id, structuredClone(d)); } };
}
const send = (m: ReturnType<typeof scripted>, drafts: ReturnType<typeof memoryDrafts>, textIn: string, draftId?: string) =>
  chat({ ...(draftId === undefined ? {} : { draftId }), text: textIn, drafts, model: m.model, modelId: MODEL, write: () => {}, now: T0, newId: () => "d1", log: () => {} });

/** The indexes of the messages carrying a cache point, each checked to be its message's last block. */
function points(input: any): number[] {
  const out: number[] = [];
  input.messages.forEach((m: any, i: number) => m.content.forEach((b: any, k: number) => {
    if (b.cachePoint !== undefined) {
      assert.equal(k, m.content.length - 1, `message ${i}'s cache point is its last block`);
      assert.deepEqual(b, CACHE);
      out.push(i);
    }
  }));
  return out;
}

test("an owner's first message caches it with a 1-hour cache point", async () => {
  const m = scripted([[text("Who is it for?"), stop()]]);
  const drafts = memoryDrafts();
  const r = await send(m, drafts, "I want a todo app");
  assert.equal(r.ok, true);
  assert.deepEqual(m.inputs[0].messages, [{ role: "user", content: [{ text: "I want a todo app" }, CACHE] }]);
  assert.equal(JSON.stringify(m.inputs[0].system).includes("cachePoint"), false);
  assert.equal(JSON.stringify(m.inputs[0].toolConfig).includes("cachePoint"), false);
});

test("a later message reads the earlier cache: points on the last two user messages only", async () => {
  const draft = { id: "d1", conversation: [
    { role: "user", text: "one" }, { role: "assistant", text: "a" },
    { role: "user", text: "two" }, { role: "assistant", text: "b" },
  ], updatedAt: T0.toISOString() };
  const m = scripted([[text("ok"), stop()]]);
  const drafts = memoryDrafts(draft);
  await send(m, drafts, "three", "d1");
  assert.deepEqual(points(m.inputs[0]), [2, 4]);
  assert.deepEqual(m.inputs[0].messages[0], { role: "user", content: [{ text: "one" }] });
  assert.deepEqual(m.inputs[0].messages[4], { role: "user", content: [{ text: "three" }, CACHE] });
  const saved = drafts.rows.get("d1");
  assert.equal(JSON.stringify(saved).includes("cachePoint"), false, "the saved conversation carries none");
  assert.deepEqual(saved.conversation.slice(-2), [{ role: "user", text: "three" }, { role: "assistant", text: "ok" }]);
});

test("a tool round inside one message moves the cache points to the tool results", async () => {
  const m = scripted([[text("Saving."), ...draftCall("t1"), stop("tool_use")], [text("Saved."), stop()]]);
  await send(m, memoryDrafts(), "make it");
  assert.equal(m.inputs.length, 2);
  assert.deepEqual(points(m.inputs[0]), [0]);
  assert.deepEqual(points(m.inputs[1]), [0, 2]);
  const results = m.inputs[1].messages[2].content;
  assert.equal(results[0].toolResult.toolUseId, "t1");
  assert.equal(results.length, 2);
  assert.equal(JSON.stringify(m.inputs[1].messages[1]).includes("cachePoint"), false, "assistant messages carry none");
});

test("a 1-hour cache write costs 2 times the input price", () => {
  const p = PRICES_PER_MTOK[MODEL]!;
  close(costUsd(MODEL, 0, 0, { readTokens: 0, writeTokens: 1_000_000, ttl: "1h" }), 2 * p.input);
  close(costUsd(MODEL, 0, 0, { readTokens: 0, writeTokens: 1_000_000 }), p.cacheWrite);
  close(costUsd(MODEL, 100, 20, { readTokens: 5000, writeTokens: 300, ttl: "1h" }), (100 * p.input + 300 * 2 * p.input + 5000 * p.cacheRead + 20 * p.output) / 1e6);
});

function memoryMeter() {
  const days = new Map<string, { calls: number; tokens: number }>();
  const row = (d: string) => days.get(d) ?? { calls: 0, tokens: 0 };
  return {
    days,
    async canSpend() { return true; },
    async reserve(d: string) { days.set(d, { ...row(d), calls: row(d).calls + 1 }); return true; },
    async record(d: string, tokens: number) { days.set(d, { ...row(d), tokens: row(d).tokens + tokens }); },
  };
}
const streamOf = (usage: Record<string, unknown>) => () => (async function* () {
  yield text("hi"); yield stop(); yield { metadata: { usage } };
})();
async function meter(usage: Record<string, unknown>) {
  const lines: string[] = [];
  const mt = memoryMeter();
  const metered = meteredModel({ model: streamOf(usage) as any, meter: mt, draftId: "d1", now: () => T0, log: (l) => void lines.push(l) });
  for await (const _ of metered({ modelId: MODEL, system: [{ text: "s" }], messages: [{ role: "user", content: [{ text: "x" }] }], toolConfig: { tools: [] } } as any)) { /* drain */ }
  return { record: JSON.parse(lines[0]!), day: mt.days.get(dayOf(T0)) };
}

test("the meter counts and prices cached tokens, and logs them", async () => {
  const { record, day } = await meter({ inputTokens: 100, outputTokens: 20, cacheReadInputTokens: 5000, cacheWriteInputTokens: 300, totalTokens: 5420 });
  assert.deepEqual(day, { calls: 1, tokens: 5420 });
  assert.equal(record.inputTokens, 100);
  assert.equal(record.outputTokens, 20);
  assert.equal(record.cacheReadTokens, 5000);
  assert.equal(record.cacheWriteTokens, 300);
  close(record.costUsd, costUsd(MODEL, 100, 20, { readTokens: 5000, writeTokens: 300, ttl: "1h" }));
});

test("a stream with no cache counts is metered as before, with zero cached tokens logged", async () => {
  const { record, day } = await meter({ inputTokens: 100, outputTokens: 20, totalTokens: 120 });
  assert.deepEqual(day, { calls: 1, tokens: 120 });
  assert.equal(record.cacheReadTokens, 0);
  assert.equal(record.cacheWriteTokens, 0);
  close(record.costUsd, costUsd(MODEL, 100, 20));
});
