// J-702: The product owner conversation is live and can only draft (PRD-007, ADR-0021 points 3 and 5, ADR-0012, ADR-0007).
// Replies stream through Bedrock from front as they are written. The model's only tool writes a draft to the drafts
// table; it cannot call pusher or anything that reaches GitHub. Each draft keeps the conversation that produced it.
// No network, AWS or GitHub calls: the model stream and the drafts table are injected. Bedrock's ConverseStream
// event shapes are used as they are, so the adapter over the AWS SDK that Lambda provides only passes them on.
// Locked once merged: an implementation pull request may not change it (ADR-0005).
//
// The implementation is src/console/chat.ts. It exports:
//   CHAT_TOOLS                 the tools offered to the model, in Bedrock's toolSpec shape
//   MAX_MODEL_CALLS            the most model calls one owner message may cause
//   chat({ draftId?, text, drafts, model, modelId, write, now, newId, log })
//     -> Promise<{ ok: true, draftId, reply } | { ok: false, reason }>
//     model(input) is an async iterable of ConverseStream events; write(chunk) sends reply text to the browser as it
//     arrives. With no draftId a new draft is made with newId(); an unknown draftId is refused with reason "no_draft".
//   bedrockModel(send) -> model   send(input) resolves to { stream }, like the SDK's ConverseStreamCommand output
// Drafts are { id, path?, content?, conversation: { role: "user" | "assistant", text }[], updatedAt }, and the
// table is { get(id) -> Promise<Draft | undefined>, put(draft) -> Promise<void> }.
import { test } from "node:test";
import assert from "node:assert/strict";
import { CHAT_TOOLS, MAX_MODEL_CALLS, chat, bedrockModel } from "../../src/console/chat.ts";
import { factoryConsole } from "../../infra/stacks/factory-console.ts";

const MODEL = "us.anthropic.claude-sonnet-4-6";
const T0 = new Date("2026-12-18T12:00:00Z");

type Event = Record<string, any>;
const text = (t: string): Event => ({ contentBlockDelta: { contentBlockIndex: 0, delta: { text: t } } });
const stop = (reason = "end_turn"): Event => ({ messageStop: { stopReason: reason } });
const usage = (): Event => ({ metadata: { usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 } } });
const toolUse = (index: number, id: string, name: string, input: unknown): Event[] => [
  { contentBlockStart: { contentBlockIndex: index, start: { toolUse: { toolUseId: id, name } } } },
  // Bedrock sends a tool's input as JSON text, possibly in pieces.
  ...chunks(JSON.stringify(input)).map((piece) => ({ contentBlockDelta: { contentBlockIndex: index, delta: { toolUse: { input: piece } } } })),
  { contentBlockStop: { contentBlockIndex: index } },
];
function chunks(s: string): string[] {
  const mid = Math.floor(s.length / 2);
  return [s.slice(0, mid), s.slice(mid)];
}

// A scripted model: each call plays the next turn's events and records what it was sent.
function scripted(turns: Event[][]) {
  const inputs: any[] = [];
  const model = (input: any) => {
    inputs.push(structuredClone(input));
    const events = turns[inputs.length - 1] ?? [text("(no more turns)"), stop()];
    return (async function* () {
      for (const e of events) yield e;
    })();
  };
  return { inputs, model };
}

function memoryDrafts() {
  const rows = new Map<string, any>();
  return {
    rows,
    async get(id: string) {
      const d = rows.get(id);
      return d === undefined ? undefined : structuredClone(d);
    },
    async put(d: any) {
      rows.set(d.id, structuredClone(d));
    },
  };
}

function base(model: any, drafts = memoryDrafts()) {
  const written: string[] = [];
  const lines: string[] = [];
  let n = 0;
  return {
    written,
    lines,
    drafts,
    args: {
      drafts,
      model,
      modelId: MODEL,
      write: (chunk: string) => void written.push(chunk),
      now: T0,
      newId: () => `draft-${++n}`,
      log: (l: string) => void lines.push(l),
    },
  };
}

const tick = () => new Promise<void>((r) => setImmediate(r));

test("the first streamed tokens reach the browser before the reply is complete", async () => {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  let finished = false;
  const model = () =>
    (async function* () {
      yield text("Let's shape ");
      await gate; // the model is still writing
      yield text("the outcome.");
      yield stop();
      finished = true;
    })();
  const s = base(model);
  let settled = false;
  const done = chat({ ...s.args, text: "I want a todo app" }).then((r) => ((settled = true), r));
  for (let i = 0; i < 20 && s.written.length === 0; i++) await tick();

  assert.deepEqual(s.written, ["Let's shape "], "the first piece was sent while the model was still writing");
  assert.equal(finished, false);
  assert.equal(settled, false, "the reply is not complete yet");

  release();
  const r = await done;
  assert.equal(r.ok, true);
  assert.deepEqual(s.written, ["Let's shape ", "the outcome."]);
  assert.equal(r.ok && r.reply, "Let's shape the outcome.");
});

test("the call goes to the pinned model, with exactly the draft tool and nothing else", async () => {
  const m = scripted([[text("ok"), stop(), usage()]]);
  const s = base(m.model);
  await chat({ ...s.args, text: "hello" });
  assert.equal(m.inputs.length, 1);
  assert.equal(m.inputs[0].modelId, MODEL);
  assert.deepEqual(m.inputs[0].toolConfig.tools, CHAT_TOOLS);
  assert.deepEqual(CHAT_TOOLS.map((t: any) => t.toolSpec.name), ["write_draft"]);
  const offered = JSON.stringify(CHAT_TOOLS).toLowerCase();
  for (const word of ["pusher", "pull_request", "github", "merge", "dispatch", "approve"]) {
    assert.ok(!offered.includes(word), `the model is not offered anything about ${word}`);
  }
});

test("the draft tool writes the draft, and only to the drafts table", async () => {
  const draft = { path: "outcomes/todo-app.md", content: "# Todo app\n\nOutcome: ...\n" };
  const m = scripted([
    [text("Drafting it now."), ...toolUse(1, "tu-1", "write_draft", draft), stop("tool_use")],
    [text(" Done: see the draft."), stop()],
  ]);
  const s = base(m.model);
  const r = await chat({ ...s.args, text: "Write it up" });
  assert.equal(r.ok, true);
  const saved = s.drafts.rows.get("draft-1");
  assert.equal(saved.path, draft.path);
  assert.equal(saved.content, draft.content);

  // The model is told the result of its tool call, against the call's own ID, and then finishes its reply.
  assert.equal(m.inputs.length, 2);
  const last = m.inputs[1].messages.at(-1);
  assert.equal(last.role, "user");
  const result = last.content.find((c: any) => c.toolResult)?.toolResult;
  assert.equal(result.toolUseId, "tu-1");
  assert.notEqual(result.status, "error");
  const asked = m.inputs[1].messages.at(-2);
  assert.equal(asked.role, "assistant");
  assert.deepEqual(asked.content.find((c: any) => c.toolUse)?.toolUse, { toolUseId: "tu-1", name: "write_draft", input: draft });
  assert.deepEqual(s.written, ["Drafting it now.", " Done: see the draft."]);
});

test("a tool the model was not given is refused, not run, and the refusal is logged", async () => {
  const m = scripted([
    [...toolUse(0, "tu-9", "open_pull_request", { path: "outcomes/x.md" }), stop("tool_use")],
    [text("I can only draft."), stop()],
  ]);
  const s = base(m.model);
  const r = await chat({ ...s.args, text: "Just merge it" });
  assert.equal(r.ok, true);
  const result = m.inputs[1].messages.at(-1).content.find((c: any) => c.toolResult)?.toolResult;
  assert.equal(result.toolUseId, "tu-9");
  assert.equal(result.status, "error");
  const draft = s.drafts.rows.get("draft-1");
  assert.equal(draft.content, undefined, "nothing was drafted");
  const refusals = s.lines.map((l) => JSON.parse(l)).filter((e) => e.outcome === "refused");
  assert.equal(refusals.length, 1);
  assert.equal(refusals[0].fn, "front");
  assert.equal(refusals[0].reason, "tool_not_allowed");
  assert.equal(refusals[0].tool, "open_pull_request");
});

test("a draft tool call with the wrong input is refused, and the draft is unchanged", async () => {
  for (const input of [{ path: "outcomes/x.md" }, { content: "x" }, { path: 7, content: "x" }, "outcomes/x.md"]) {
    const m = scripted([[...toolUse(0, "tu-2", "write_draft", input), stop("tool_use")], [text("ok"), stop()]]);
    const s = base(m.model);
    await chat({ ...s.args, text: "draft" });
    const result = m.inputs[1].messages.at(-1).content.find((c: any) => c.toolResult)?.toolResult;
    assert.equal(result.status, "error", `refused: ${JSON.stringify(input)}`);
    assert.equal(s.drafts.rows.get("draft-1").content, undefined);
  }
});

test("one owner message causes at most MAX_MODEL_CALLS model calls, however many tools the model asks for", async () => {
  assert.ok(Number.isInteger(MAX_MODEL_CALLS) && MAX_MODEL_CALLS >= 2 && MAX_MODEL_CALLS <= 8);
  const loop = Array.from({ length: 20 }, (_, i) => [
    ...toolUse(0, `tu-${i}`, "write_draft", { path: "outcomes/x.md", content: `v${i}` }),
    stop("tool_use"),
  ]);
  const m = scripted(loop);
  const s = base(m.model);
  await chat({ ...s.args, text: "loop" });
  assert.equal(m.inputs.length, MAX_MODEL_CALLS);
});

test("each draft keeps the conversation that produced it, and the next message continues it", async () => {
  const drafts = memoryDrafts();
  const first = scripted([[text("What should it do?"), stop()]]);
  const s1 = base(first.model, drafts);
  const r1 = await chat({ ...s1.args, text: "I want a todo app" });
  assert.equal(r1.ok && r1.draftId, "draft-1");
  assert.deepEqual(drafts.rows.get("draft-1").conversation, [
    { role: "user", text: "I want a todo app" },
    { role: "assistant", text: "What should it do?" },
  ]);
  assert.equal(drafts.rows.get("draft-1").updatedAt, T0.toISOString());

  const second = scripted([[text("Got it."), stop()]]);
  const s2 = base(second.model, drafts);
  const T1 = new Date("2026-12-18T12:05:00Z");
  const r2 = await chat({ ...s2.args, now: T1, draftId: "draft-1", text: "Lists and due dates" });
  assert.equal(r2.ok && r2.draftId, "draft-1");
  assert.deepEqual(
    second.inputs[0].messages.map((msg: any) => [msg.role, msg.content.map((c: any) => c.text).join("")]),
    [
      ["user", "I want a todo app"],
      ["assistant", "What should it do?"],
      ["user", "Lists and due dates"],
    ],
  );
  assert.deepEqual(drafts.rows.get("draft-1").conversation.map((t: any) => t.text), [
    "I want a todo app",
    "What should it do?",
    "Lists and due dates",
    "Got it.",
  ]);
  assert.equal(drafts.rows.get("draft-1").updatedAt, T1.toISOString(), "a later message updates the draft's time");
});

test("an unknown draft is refused before the model is called", async () => {
  const m = scripted([[text("x"), stop()]]);
  const s = base(m.model);
  const r = await chat({ ...s.args, draftId: "nope", text: "hi" });
  assert.deepEqual(r, { ok: false, reason: "no_draft" });
  assert.equal(m.inputs.length, 0);
});

test("bedrockModel passes the request to ConverseStream and the stream's events back unchanged", async () => {
  const events = [text("a"), text("b"), stop(), usage()];
  const sent: any[] = [];
  const model = bedrockModel(async (input: any) => {
    sent.push(input);
    return { stream: (async function* () { for (const e of events) yield e; })() };
  });
  const input: any = { modelId: MODEL, system: [{ text: "s" }], messages: [{ role: "user", content: [{ text: "hi" }] }], toolConfig: { tools: CHAT_TOOLS } };
  const got: any[] = [];
  for await (const e of model(input)) got.push(e);
  assert.deepEqual(sent, [input]);
  assert.deepEqual(got, events);
});

// The stack side of J-702: the reply streams over front's URL, and front's role cannot reach GitHub.
const t = factoryConsole({
  region: "us-east-1",
  accountId: "123456789012",
  modelIds: ["arn:aws:bedrock:us-east-1:123456789012:inference-profile/us.anthropic.claude-sonnet-4-6"],
  frontReservedConcurrency: 2,
});

test("front's URL streams responses", () => {
  assert.equal(t.Resources.FrontUrl!.Properties.InvokeMode, "RESPONSE_STREAM");
});

// A small evaluator over the template: a role may do (action, resource) only if an Allow names both exactly.
function allows(roleId: string, action: string, resourceId: string): boolean {
  const docs = t.Resources[roleId]!.Properties.Policies.map((p: any) => p.PolicyDocument);
  for (const d of docs) {
    for (const s of [d.Statement].flat()) {
      if (s.Effect !== "Allow") continue;
      const actions = [s.Action].flat();
      const resources = [s.Resource].flat().map((r: any) => r?.Ref ?? r?.["Fn::GetAtt"]?.[0] ?? r);
      const actionOk = actions.some((a: string) => a === action || a === "*" || (a.endsWith(":*") && action.startsWith(a.slice(0, -1))));
      if (actionOk && (resources.includes(resourceId) || resources.includes("*"))) return true;
    }
  }
  return false;
}

test("front's role is refused the GitHub App's private key, so it cannot write to GitHub", () => {
  assert.equal(allows("FrontRole", "secretsmanager:GetSecretValue", "GitHubAppPrivateKey"), false);
  assert.equal(allows("PusherRole", "secretsmanager:GetSecretValue", "GitHubAppPrivateKey"), true, "the evaluator sees pusher's grant");
  const env = t.Resources.FrontFunction!.Properties.Environment.Variables;
  assert.ok(!JSON.stringify(env).includes("GitHubAppPrivateKey"), "front is not told where the private key is");
});

test("front's model calls and draft writes are allowed, and front can do nothing to the drafts table beyond read and write", () => {
  const profile = "arn:aws:bedrock:us-east-1:123456789012:inference-profile/us.anthropic.claude-sonnet-4-6";
  assert.equal(allows("FrontRole", "bedrock:InvokeModelWithResponseStream", profile), true);
  assert.equal(allows("FrontRole", "dynamodb:PutItem", "DraftsTable"), true);
  assert.equal(allows("FrontRole", "dynamodb:GetItem", "DraftsTable"), true);
  for (const a of ["dynamodb:DeleteTable", "dynamodb:DeleteItem", "dynamodb:Scan", "dynamodb:UpdateTable"]) {
    assert.equal(allows("FrontRole", a, "DraftsTable"), false, a);
  }
});
