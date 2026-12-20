// A Model that calls Bedrock's Converse through the AWS CLI already on GitHub's runners (ADR-0012, ADR-0017).
// The factory takes on no package for this. The request, prompt included, goes in a private temporary file,
// never on the CLI's command line. The job's AWS credentials come from GitHub OIDC (factory-agents). Each reply's usage is
// priced from Bedrock's reported tokens. A reply cut off at its token limit is an error, never a partial output.
// Tests: tests/J-102/product-owner-workflow.test.ts.
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { costUsd } from "../console/spend.ts";
import type { Model } from "./run.ts";

export type Exec = (args: string[], request: string) => { status: number | null; stdout: string; stderr: string };

/** The AWS CLI arguments for Converse. awsExec adds the request file. */
export function converseArgs(region: string): string[] {
  return ["bedrock-runtime", "converse", "--region", region, "--output", "json"];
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
export interface ForcedTool { name: string; description: string; schema: Record<string, unknown>; strict?: boolean }

export function bedrockCliModel(o: { modelId: string; region: string; maxTokens: number; tool?: ForcedTool; exec?: Exec }): Model {
  costUsd(o.modelId, 0, 0); // throws now, before any call, if the model has no price
  const exec = o.exec ?? awsExec();
  return async (request) => {
    const input = JSON.stringify({
      modelId: o.modelId,
      messages: [{ role: "user", content: [
        { text: request.prompt },
        // Images follow the text, in order; the CLI's JSON input carries their bytes as base64 (J-109).
        ...(request.images ?? []).map((i) => ({ image: { format: i.format, source: { bytes: Buffer.from(i.bytes).toString("base64") } } })),
      ] }],
      inferenceConfig: { maxTokens: o.maxTokens },
      ...(o.tool === undefined ? {} : {
        toolConfig: {
          tools: [{ toolSpec: { name: o.tool.name, description: o.tool.description, inputSchema: { json: o.tool.schema }, ...(o.tool.strict === true ? { strict: true } : {}) } }],
          toolChoice: { tool: { name: o.tool.name } },
        },
      }),
    });
    const r = exec(converseArgs(o.region), input);
    if (r.status !== 0) {
      throw new Error(`Bedrock refused the call: ${(r.stderr || "no message").trim().split("\n")[0]!.slice(0, 300)}`);
    }
    let reply: any;
    try {
      reply = JSON.parse(r.stdout);
    } catch {
      throw new Error("Bedrock's reply was not JSON");
    }
    const expected = o.tool === undefined ? "end_turn" : "tool_use";
    if (reply?.stopReason !== expected) throw new Error(`Bedrock's reply stopped with ${String(reply?.stopReason)}, not ${expected}`);
    const content: unknown[] = Array.isArray(reply?.output?.message?.content) ? reply.output.message.content : [];
    let text: string;
    if (o.tool === undefined) {
      text = content.map((c: any) => (typeof c?.text === "string" ? c.text : "")).join("");
      if (text === "") throw new Error("Bedrock's reply had no text");
    } else {
      // Only the one call to the forced tool is read; any text beside it is ignored.
      const calls = content.map((c: any) => c?.toolUse).filter((u: any) => u !== undefined);
      if (calls.length !== 1 || calls[0]?.name !== o.tool.name) throw new Error(`Bedrock's reply did not call ${o.tool.name} exactly once`);
      const input = calls[0].input;
      if (typeof input !== "object" || input === null || Array.isArray(input)) throw new Error(`${o.tool.name}'s input is not an object`);
      text = JSON.stringify(decodeStringFields(input, o.tool.schema));
    }
    const inputTokens = Number(reply?.usage?.inputTokens);
    const outputTokens = Number(reply?.usage?.outputTokens);
    if (!Number.isFinite(inputTokens) || !Number.isFinite(outputTokens)) throw new Error("Bedrock's reply had no usage");
    return { output: text, tokens: inputTokens + outputTokens, costUsd: costUsd(o.modelId, inputTokens, outputTokens) };
  };
}
