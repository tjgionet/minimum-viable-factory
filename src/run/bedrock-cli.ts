// A Model that calls Bedrock's Converse through the AWS CLI already on GitHub's runners (ADR-0012, ADR-0017).
// The factory takes on no package for this. The request, prompt included, goes on the CLI's standard input,
// never on its command line. The job's AWS credentials come from GitHub OIDC (factory-agents). Each reply's usage is
// priced from Bedrock's reported tokens. A reply cut off at its token limit is an error, never a partial output.
// Tests: tests/J-102/product-owner-workflow.test.ts.
import { spawnSync } from "node:child_process";
import { costUsd } from "../console/spend.ts";
import type { Model } from "./run.ts";

export type Exec = (args: string[], input: string) => { status: number | null; stdout: string; stderr: string };

/** The AWS CLI arguments: Converse, its whole request read from standard input. */
export function converseArgs(region: string): string[] {
  return ["bedrock-runtime", "converse", "--cli-input-json", "file:///dev/stdin", "--region", region, "--output", "json"];
}

/**
 * Runs the AWS CLI with the input on standard input. Node gives a child a socket for standard input, which the CLI
 * cannot open as file:///dev/stdin, so the input goes through cat, which hands the CLI a real pipe. The command and
 * its arguments are passed to sh as positional parameters, never parsed as shell text.
 */
export const awsExec = (aws = "aws"): Exec => (args, input) => {
  const r = spawnSync("sh", ["-c", 'cat | "$@"', "sh", aws, ...args], { input, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
  if (r.error) return { status: null, stdout: "", stderr: `${aws} could not run: ${r.error.message}` };
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
};

export function bedrockCliModel(o: { modelId: string; region: string; maxTokens: number; exec?: Exec }): Model {
  costUsd(o.modelId, 0, 0); // throws now, before any call, if the model has no price
  const exec = o.exec ?? awsExec();
  return async (request) => {
    const input = JSON.stringify({
      modelId: o.modelId,
      messages: [{ role: "user", content: [{ text: request.prompt }] }],
      inferenceConfig: { maxTokens: o.maxTokens },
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
    if (reply?.stopReason !== "end_turn") throw new Error(`Bedrock's reply stopped with ${String(reply?.stopReason)}, not end_turn`);
    const content = reply?.output?.message?.content;
    const text = Array.isArray(content) ? content.map((c: any) => (typeof c?.text === "string" ? c.text : "")).join("") : "";
    if (text === "") throw new Error("Bedrock's reply had no text");
    const inputTokens = Number(reply?.usage?.inputTokens);
    const outputTokens = Number(reply?.usage?.outputTokens);
    if (!Number.isFinite(inputTokens) || !Number.isFinite(outputTokens)) throw new Error("Bedrock's reply had no usage");
    return { output: text, tokens: inputTokens + outputTokens, costUsd: costUsd(o.modelId, inputTokens, outputTokens) };
  };
}
