// A Model that calls Bedrock's Converse through the AWS CLI already on GitHub's runners (ADR-0012, ADR-0057).
// The factory takes on no package for this. The request, prompt included, goes in a private temporary file,
// never on the CLI's command line. The job's AWS credentials come from GitHub OIDC (factory-agents). Each reply's usage is
// priced from Bedrock's reported tokens. A reply cut off at its token limit is an error, never a partial output.
// Tests: tests/J-102/product-owner-workflow.test.ts, tests/J-245/sonnet-5-6.test.ts.
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { costUsd } from "../console/spend.ts";
import { ModelCallError, notOffered, type Model, type ModelRequest, type ModelResponse, type ModelTool, type ToolCall } from "./run.ts";

export type Exec = (args: string[], request: string) => { status: number | null; stdout: string; stderr: string };

/** The AWS CLI arguments for Converse. awsExec adds the request file. */
export function converseArgs(region: string): string[] {
  // The CLI waits 60 s for a reply by default; a build reply that writes whole files can take minutes.
  return ["bedrock-runtime", "converse", "--region", region, "--output", "json", "--cli-read-timeout", "900"];
}

/**
 * Runs the AWS CLI with the request in a private file: the CLI cannot read --cli-input-json from standard input
 * (it rejected it as invalid JSON on the first live run, 2026-12-19). The file is in a folder only this user can
 * open, readable only by this user, and removed as soon as the CLI ends. Nothing goes through a shell.
 */
export const awsExec = (aws = "aws"): Exec => (args, request) => {
  const dir = mkdtempSync(join(tmpdir(), "bedrock-request-"));
  try {
    const file = join(dir, "request.json");
    writeFileSync(file, request, { mode: 0o600 });
    const r = spawnSync(aws, [...args, "--cli-input-json", `file://${file}`], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
    if (r.error) return { status: null, stdout: "", stderr: `${aws} could not run: ${r.error.message}` };
    return { status: r.status, stdout: r.stdout, stderr: r.stderr };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

/**
 * A model may send a tool's list or object field as a string holding JSON (live run 50562692351). Each top-level field
 * the schema declares an array or object, sent as a string that parses to exactly that type, is decoded once. Anything
 * else is left as it came, for the stage's strict parser to judge.
 */
function decodeStringFields(input: Record<string, unknown>, schema: Record<string, unknown>): Record<string, unknown> {
  const props = (schema["properties"] ?? {}) as Record<string, { type?: unknown }>;
  const out: Record<string, unknown> = { ...input };
  for (const [key, value] of Object.entries(input)) {
    const type = Object.hasOwn(props, key) ? props[key]?.type : undefined;
    if ((type !== "array" && type !== "object") || typeof value !== "string") continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(value);
    } catch {
      continue;
    }
    const isArray = Array.isArray(parsed);
    if (type === "array" ? isArray : typeof parsed === "object" && parsed !== null && !isArray) out[key] = parsed;
  }
  return out;
}

/** A tool the model is forced to call: its reply is then the tool's input, as JSON, never prose. */
export type ForcedTool = ModelTool;

const toolSpec = (t: ModelTool) => ({ toolSpec: { name: t.name, description: t.description, inputSchema: { json: t.schema }, ...(t.strict === true ? { strict: true } : {}) } });

/** Converse image blocks; the CLI's JSON input carries their bytes as base64 (J-109; in a tool's result, J-121). */
const imageBlocks = (images: readonly { format: "png"; bytes: Uint8Array }[] | undefined) =>
  (images ?? []).map((i) => ({ image: { format: i.format, source: { bytes: Buffer.from(i.bytes).toString("base64") } } }));

/** More than Claude counts for one image, whatever its size, and for what Bedrock adds around a request, such as its tool instructions. */
const IMAGE_TOKENS = 5_000, AROUND_TOKENS = 2_000;

/** Models that think before every answer, cannot be forced to call a tool, and refuse a conversation whose earlier turns changed (J-245, ADR-0057). */
const ALWAYS_THINKS: ReadonlySet<string> = new Set(["us.anthropic.claude-sonnet-5-6"]);
/** What such a model may think, beside the answer the caller leaves room for: Bedrock counts both against maxTokens. */
const THINKING_TOKENS = 24_000;
/** The name of the call that stands for an answer that called no tool. Its turn is answered, and asked again, like any other. */
const NO_TOOL = "plain_text";

export function bedrockCliModel(o: { modelId: string; region: string; maxTokens: number; tool?: ForcedTool; exec?: Exec }): Model {
  costUsd(o.modelId, 0, 0); // throws now, before any call, if the model has no price
  const exec = o.exec ?? awsExec();
  const thinks = ALWAYS_THINKS.has(o.modelId.slice(o.modelId.lastIndexOf("/") + 1));
  const maxTokens = o.maxTokens + (thinks ? THINKING_TOKENS : 0);
  // What such a model said, thinking included, by its first call's id; and what a turn was told beside its tool results.
  // Both go back exactly as they were in every later request of the conversation.
  const said = new Map<string, unknown[]>();
  const told = new Map<string, string>();
  const converse = (request: ModelRequest) => {
    // J-113 (ADR-0031): a request with tools is one turn of a tool-use conversation; the turns so far follow the prompt.
    const tools = request.tools;
    const turns = request.turns ?? [];
    const forced = request.choice !== undefined && request.choice !== "any" ? request.choice : undefined;
    const turnKey = (turns: readonly { calls: readonly ToolCall[] }[]) => (turns.length === 0 ? `prompt ${request.prompt}` : `call ${turns.at(-1)!.calls[0]?.id}`);
    if (thinks && tools !== undefined && forced !== undefined) told.set(turnKey(turns), `This is your last turn: call ${forced} now.`);
    const note = (upTo: number) => { const t = told.get(turnKey(turns.slice(0, upTo))); return tools === undefined || t === undefined ? [] : [{ text: t }]; };
    const ask = !thinks ? [] : tools !== undefined ? [{ text: "Answer every turn by calling your tools. What you write outside a call is not read." }]
      : o.tool !== undefined ? [{ text: `Answer by calling ${o.tool.name}, once. What you write outside the call is not read.` }] : [];
    const auto = { auto: {} };
    const toolConfig = thinks && tools !== undefined ? { tools: tools.map(toolSpec), toolChoice: auto }
      : thinks && o.tool !== undefined ? { tools: [toolSpec(o.tool)], toolChoice: auto }
      : tools !== undefined
      ? { tools: tools.map(toolSpec), toolChoice: request.choice === undefined || request.choice === "any" ? { any: {} } : { tool: { name: request.choice } } }
      : o.tool === undefined ? undefined : { tools: [toolSpec(o.tool)], toolChoice: { tool: { name: o.tool.name } } };
    const messages: { role: string; content: unknown[] }[] = [{ role: "user", content: [
        { text: request.prompt },
        // Images follow the text, in order; the CLI's JSON input carries their bytes as base64 (J-109).
        ...imageBlocks(request.images), ...ask, ...note(0),
      ] }, ...(tools === undefined ? [] : turns.flatMap((t, i) => [
        { role: "assistant", content: said.get(t.calls[0]?.id ?? "") ?? t.calls.map((c) => ({ toolUse: { toolUseId: c.id, name: c.name, input: c.input } })) },
        { role: "user", content: [...t.calls[0]?.name === NO_TOOL ? [{ text: "You called no tool. Call one now." }] : t.results.map((r) => ({ toolResult: { toolUseId: r.id, content: [{ text: r.text }, ...imageBlocks(r.images)], ...(r.error === true ? { status: "error" } : {}) } })), ...note(i + 1)] },
      ]))];
    // ADR-0034: a turn of a conversation (tools offered, none forced) caches the conversation so far, after the last
    // block of its last user message, and reads what the previous turn cached, after the user message before it.
    // A single call, or the forced last turn, would only pay for a write nobody reads.
    if (tools !== undefined && (request.choice === undefined || request.choice === "any")) {
      const users = messages.flatMap((m, i) => (m.role === "user" ? [i] : []));
      for (const i of users.slice(-2)) messages[i] = { ...messages[i]!, content: [...messages[i]!.content, { cachePoint: { type: "default" } }] };
    }
    const input = JSON.stringify({
      modelId: o.modelId,
      messages,
      inferenceConfig: { maxTokens },
      ...(toolConfig === undefined ? {} : { toolConfig }),
    });
    return { tools, toolConfig, input };
  };
  // J-194 (ADR-0051): no text has more tokens than bytes, and all of it may be written to the cache, the dearest way to send it.
  const mostUsd = (request: ModelRequest): number => {
    const images = [...(request.images ?? []), ...(request.turns ?? []).flatMap((t) => t.results.flatMap((r) => r.images ?? []))];
    const bytes = Buffer.byteLength(converse(request).input, "utf8") - images.reduce((n, i) => n + 4 * Math.ceil(i.bytes.length / 3), 0);
    return costUsd(o.modelId, 0, maxTokens, { readTokens: 0, writeTokens: bytes + images.length * IMAGE_TOKENS + AROUND_TOKENS });
  };
  const model = async (request: ModelRequest): Promise<ModelResponse> => {
    const { tools, toolConfig, input } = converse(request);
    const r = exec(converseArgs(o.region), input);
    if (r.status !== 0) {
      throw new ModelCallError(`Bedrock refused the call: ${(r.stderr || "no message").trim().split("\n")[0]!.slice(0, 300)}`);
    }
    let reply: any;
    try {
      reply = JSON.parse(r.stdout);
    } catch {
      throw new Error("Bedrock's reply was not JSON");
    }
    const expected = toolConfig === undefined ? "end_turn" : "tool_use";
    const content: unknown[] = Array.isArray(reply?.output?.message?.content) ? reply.output.message.content : [];
    // An answer in words where a tool was asked for: in a conversation it is a turn, answered like the others.
    const inWords = thinks && tools !== undefined && reply?.stopReason === "end_turn" && content.some((c: any) => typeof c?.text === "string" && c.text.trim() !== "");
    // The call was made and billed: what it cost goes with the error, whatever is wrong with the reply (kit E12, J-264).
    const unusable = (why: string): ModelCallError => {
      let usage: { tokens: number; costUsd: number } | undefined;
      const inT = Number(reply?.usage?.inputTokens), outT = Number(reply?.usage?.outputTokens);
      if (Number.isFinite(inT) && Number.isFinite(outT)) {
        const n = (f: string) => (typeof reply.usage[f] === "number" && reply.usage[f] >= 0 ? reply.usage[f] : 0);
        const cache = { readTokens: n("cacheReadInputTokens"), writeTokens: n("cacheWriteInputTokens") };
        usage = { tokens: inT + cache.readTokens + cache.writeTokens + outT, costUsd: costUsd(o.modelId, inT, outT, cache) };
      }
      return new ModelCallError(why, usage);
    };
    if (reply?.stopReason !== expected && !inWords) throw unusable(`Bedrock's reply stopped with ${String(reply?.stopReason)}, not ${expected}`);
    let text: string;
    let calls: ToolCall[] | undefined;
    if (inWords) {
      calls = [{ id: `${NO_TOOL}-${randomUUID()}`, name: NO_TOOL, input: {} }];
      text = "";
    } else if (tools !== undefined) {
      // Every call is read, in order; each must name a tool offered and carry an object. Any text beside them is ignored.
      calls = [];
      for (const u of content.map((c: any) => c?.toolUse).filter((u: any) => u !== undefined)) {
        const tool = tools.find((t) => t.name === u?.name);
        if (tool === undefined) throw unusable(notOffered(String(u?.name)));
        if (typeof u.toolUseId !== "string" || u.toolUseId === "") throw unusable(`a call to ${tool.name} has no ID`);
        if (typeof u.input !== "object" || u.input === null || Array.isArray(u.input)) throw unusable(`${tool.name}'s input is not an object`);
        calls.push({ id: u.toolUseId, name: tool.name, input: decodeStringFields(u.input, tool.schema) });
      }
      if (calls.length === 0) throw unusable("Bedrock's reply called no tool");
      text = "";
    } else if (o.tool === undefined) {
      text = content.map((c: any) => (typeof c?.text === "string" ? c.text : "")).join("");
      if (text === "") throw unusable("Bedrock's reply had no text");
    } else {
      // Only the one call to the forced tool is read; any text beside it is ignored.
      const forced = content.map((c: any) => c?.toolUse).filter((u: any) => u !== undefined);
      if (forced.length !== 1 || forced[0]?.name !== o.tool.name) throw unusable(`Bedrock's reply did not call ${o.tool.name} exactly once`);
      const input = forced[0].input;
      if (typeof input !== "object" || input === null || Array.isArray(input)) throw unusable(`${o.tool.name}'s input is not an object`);
      text = JSON.stringify(decodeStringFields(input, o.tool.schema));
    }
    if (thinks && calls !== undefined) said.set(calls[0]!.id, content);
    const inputTokens = Number(reply?.usage?.inputTokens);
    const outputTokens = Number(reply?.usage?.outputTokens);
    if (!Number.isFinite(inputTokens) || !Number.isFinite(outputTokens)) throw new Error("Bedrock's reply had no usage");
    // With caching on, inputTokens excludes the tokens read from or written to the cache; they are counted and priced too.
    const cacheCount = (field: string): number => {
      const v = reply.usage[field];
      if (v === undefined) return 0;
      if (typeof v !== "number" || v < 0) throw new Error(`Bedrock's reply had a bad usage ${field}`);
      return v;
    };
    const cache = { readTokens: cacheCount("cacheReadInputTokens"), writeTokens: cacheCount("cacheWriteInputTokens") };
    return {
      output: text, ...(calls === undefined ? {} : { calls }),
      tokens: inputTokens + cache.readTokens + cache.writeTokens + outputTokens,
      costUsd: costUsd(o.modelId, inputTokens, outputTokens, cache),
      ...(cache.readTokens > 0 ? { cacheReadTokens: cache.readTokens } : {}),
    };
  };
  return Object.assign(model, { mostUsd });
}
