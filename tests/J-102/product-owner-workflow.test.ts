// J-102: the product owner's workflow, start to merge (PRD-001; ADR-0022, ADR-0023, ADR-0012, ADR-0004, ADR-0007).
// The owner starts it for one approved outcome. Two jobs, each signed in to AWS for one thing:
//   propose (factory-agents): reads the outcome from main and the product's graph, makes the product owner's one
//     model call through Bedrock, metered by the run's caps, and hands on the checked patch. It writes nothing.
//   apply (factory-gate): reads the gate app's key, checks the patch again, applies it to the product repository
//     and merges it once its checks pass. It holds no write access to this repository.
// The model is called through the runner's AWS CLI. The request, prompt included, goes in a private temporary file
// (the CLI cannot read --cli-input-json from standard input), never on a command line, and the file is removed after.
// No network or AWS calls: the AWS CLI, GitHub and the model are injected.
// Locked once merged: an implementation pull request may not change it (ADR-0005).
//
// The implementation exports:
//   src/consistency/workflows.ts   GATE_ENVIRONMENT ("factory-gate"); id-token: write is allowed there and in factory-agents
//   src/run/bedrock-cli.ts         converseArgs(region), awsExec(aws) -> Exec, bedrockCliModel({ modelId, region, maxTokens, exec }) -> Model
//                                  exec(args, request) runs the CLI with the request in a private file it removes after
//                                  exec(args, input) -> { status, stdout, stderr }
//   src/product-owner/propose-run.ts
//     PROPOSE_REFUSALS, meteredCall(model, caps, now) -> { call, usage }, alreadyProposed(graph, outcomeFile),
//     githubGraphReader(fetch) -> readGraph(repository), encodePatch(patch), decodePatch(text) -> ProductPatch,
//     proposeForOutcome({ outcomeFile, readOutcome, factoryRepository, readGraph, model, caps, now })
//       -> { ok: true, proposal, patch, usage } | { ok: false, reason, detail, usage }
//   src/gate/product-apply.ts      applyAndMerge({ writer, patch, sleep, attempts, pollMs })
//       -> { status: "merged", pr, sha } | { status: "pending", pr, detail } | { status: "refused", reason?, detail, pr? }
//   .github/workflows/product-owner.yml
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync, mkdtempSync, writeFileSync, chmodSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkWorkflowText, GATE_ENVIRONMENT, type Problem } from "../../src/consistency/workflows.ts";
import { REPOSITORY } from "../../src/config.ts";
import { converseArgs, awsExec, bedrockCliModel } from "../../src/run/bedrock-cli.ts";
import {
  PROPOSE_REFUSALS, meteredCall, alreadyProposed, githubGraphReader, encodePatch, decodePatch, proposeForOutcome,
} from "../../src/product-owner/propose-run.ts";
import { applyAndMerge } from "../../src/gate/product-apply.ts";
import { REFUSALS } from "../../src/product-owner/product-owner.ts";
import { CapReached, type ModelRequest, type RunCaps } from "../../src/run/run.ts";
import type { ProductPatch } from "../../src/product-owner/product-owner.ts";

const GUARD = `if: github.repository == '${REPOSITORY}' && github.actor == github.repository_owner`;
const T0 = new Date("2026-12-19T12:00:00Z");
const MODEL = "us.anthropic.claude-sonnet-4-6";
const PRODUCT = "tjgionet/tictactoe";
const FACTORY = "tjgionet/minimum-viable-factory";
const OUTCOME_FILE = "outcomes/tic-tac-toe.md";
const OUTCOME = `# Tic Tac Toe\n\nPersonas: Kids\nRepository: ${PRODUCT}\n\n## Done when\n- A child can play a game against a friend.\n`;

const rules = (p: Problem[]) => p.map((x) => x.rule).sort();
const wf = (jobs: string) => `on:\n  workflow_dispatch:\npermissions:\n  contents: read\njobs:\n${jobs}`;
const job = (name: string, body: string) => `  ${name}:\n    ${GUARD}\n    runs-on: ubuntu-latest\n${body}`;

// ---- the consistency check (ADR-0023) ----

test("id-token: write is allowed in the factory-gate environment, for a job that cannot write", () => {
  assert.equal(GATE_ENVIRONMENT, "factory-gate");
  const ok = wf(job("apply", "    environment: factory-gate\n    permissions:\n      contents: read\n      id-token: write\n"));
  assert.deepEqual(checkWorkflowText("w.yml", ok), []);
  const named = wf(job("apply", "    environment:\n      name: factory-gate\n    permissions:\n      contents: read\n      id-token: write\n"));
  assert.deepEqual(checkWorkflowText("w.yml", named), []);
});

test("a factory-gate job that signs in to AWS may not also write to this repository", () => {
  const text = wf(job("apply", "    environment: factory-gate\n    permissions:\n      contents: write\n      id-token: write\n"));
  assert.ok(rules(checkWorkflowText("w.yml", text)).includes("secret-and-write"));
});

test("any other environment, a look-alike name, or the top level is still refused", () => {
  for (const env of ["factory-gates", "factory-gate-2", "Factory-Gate", "gate"]) {
    const text = wf(job("a", `    environment: ${env}\n    permissions:\n      contents: read\n      id-token: write\n`));
    assert.ok(rules(checkWorkflowText("w.yml", text)).includes("id-token-scope"), env);
  }
  const top = `on:\n  workflow_dispatch:\npermissions:\n  contents: read\n  id-token: write\njobs:\n${job("a", "    environment: factory-gate\n")}`;
  assert.ok(rules(checkWorkflowText("w.yml", top)).includes("id-token-scope"));
});

// ---- the model, through the runner's AWS CLI ----

function fakeAws(answer: unknown, status = 0, stderr = "") {
  const calls: { args: string[]; input: string }[] = [];
  const exec = (args: string[], input: string) => {
    calls.push({ args, input });
    return { status, stdout: typeof answer === "string" ? answer : JSON.stringify(answer), stderr };
  };
  return { calls, exec };
}
const REPLY = (text: string, stopReason = "end_turn") => ({
  output: { message: { role: "assistant", content: [{ text }] } },
  stopReason,
  usage: { inputTokens: 1000, outputTokens: 2000, totalTokens: 3000 },
});

test("the model is called with Converse, the prompt never on a command line, and its usage priced", async () => {
  const aws = fakeAws(REPLY("{\"jobs\":[]}"));
  const model = bedrockCliModel({ modelId: MODEL, region: "us-east-1", maxTokens: 8000, exec: aws.exec });
  const prompt = "SECRET-LOOKING PROMPT TEXT 12345";
  const r = await model({ intentId: "outcome:x", prompt });
  assert.equal(r.output, "{\"jobs\":[]}");
  assert.equal(r.tokens, 3000);
  assert.ok(Math.abs(r.costUsd - (1000 * 3.3 + 2000 * 16.5) / 1e6) < 1e-12);
  assert.equal(aws.calls.length, 1);
  assert.deepEqual(aws.calls[0]!.args, converseArgs("us-east-1"));
  assert.ok(!aws.calls[0]!.args.join(" ").includes(prompt), "the prompt is never on the command line");
  const input = JSON.parse(aws.calls[0]!.input);
  assert.equal(input.modelId, MODEL);
  assert.deepEqual(input.messages, [{ role: "user", content: [{ text: prompt }] }]);
  assert.equal(input.inferenceConfig.maxTokens, 8000);
  assert.deepEqual(converseArgs("us-east-1").slice(0, 2), ["bedrock-runtime", "converse"]);
  assert.ok(!converseArgs("us-east-1").includes("--cli-input-json"), "awsExec adds the request file");
});

test("the CLI reads the request from a private file, which is gone afterwards", () => {
  // A stand-in for the AWS CLI: prints the file --cli-input-json names, its mode, and the other arguments.
  const dir = mkdtempSync(join(tmpdir(), "fake-aws-"));
  try {
    const fake = join(dir, "aws");
    writeFileSync(fake, [
      "#!/bin/sh",
      'for a in "$@"; do case "$a" in file://*) f="${a#file://}";; esac; done',
      'printf "%s\\n" "$(stat -c %a "$f")"',
      'printf "%s\\n" "$f"',
      'cat "$f"',
    ].join("\n") + "\n");
    chmodSync(fake, 0o755);
    const request = JSON.stringify({ modelId: MODEL, messages: [{ role: "user", content: [{ text: "PROMPT 'quoted' $HOME `x`" }] }] });
    const r = awsExec(fake)(converseArgs("us-east-1"), request);
    assert.equal(r.status, 0, r.stderr);
    const [mode, file, ...rest] = r.stdout.split("\n");
    assert.equal(mode, "600", "only this user can read the request");
    assert.equal(rest.join("\n"), request, "the CLI reads exactly the request");
    assert.ok(!existsSync(file!), "the request file is removed");
    assert.ok(!existsSync(join(file!, "..")) || file!.startsWith(tmpdir()), "it lived in the temporary folder");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a reply cut off, empty, unreadable or refused by AWS is an error, not an output", async () => {
  for (const aws of [
    fakeAws(REPLY("{\"jobs\":", "max_tokens")),
    fakeAws(REPLY("")),
    fakeAws("not json"),
    fakeAws({ output: {} }),
    fakeAws("", 254, "An error occurred (AccessDeniedException) when calling the Converse operation"),
    fakeAws(REPLY("looks fine"), 1, "the CLI failed after printing"),
  ]) {
    const model = bedrockCliModel({ modelId: MODEL, region: "us-east-1", maxTokens: 8000, exec: aws.exec });
    await assert.rejects(model({ intentId: "i", prompt: "p" }));
  }
});

test("a model with no known price is refused before it is called", () => {
  const aws = fakeAws(REPLY("x"));
  assert.throws(() => bedrockCliModel({ modelId: "us.anthropic.unknown-model", region: "us-east-1", maxTokens: 10, exec: aws.exec }));
  assert.equal(aws.calls.length, 0);
});

// ---- the meter ----

const caps = (o: Partial<RunCaps> = {}): RunCaps => ({ calls: 50, tokens: 2_000_000, costUsd: 3, deadline: new Date(T0.getTime() + 3_600_000), ...o });
const fixedModel = (tokens = 100, costUsd = 0.01) => async (_r: ModelRequest) => ({ output: "x", tokens, costUsd });

test("the meter counts each call and refuses one at any cap, before calling the model", async () => {
  {
    const m = meteredCall(fixedModel(), caps(), () => T0);
    await m.call({ intentId: "i", prompt: "p" });
    assert.deepEqual(m.usage, { calls: 1, tokens: 100, costUsd: 0.01 });
  }
  for (const c of [caps({ calls: 1 }), caps({ tokens: 100 }), caps({ costUsd: 0.01 }), caps({ deadline: T0 })]) {
    let called = 0;
    const model = async (r: ModelRequest) => { called++; return fixedModel()(r); };
    const m = meteredCall(model, c, () => T0);
    if (c.deadline.getTime() > T0.getTime()) await m.call({ intentId: "i", prompt: "p" });
    const before = called;
    await assert.rejects(m.call({ intentId: "i", prompt: "p" }), CapReached);
    assert.equal(called, before, "the model is not called at a cap");
  }
});

// ---- proposing ----

const graphWith = (outcome: string) => `# Graph\n\n## Outcomes\n\n| ID | Outcome | Factory outcome |\n|---|---|---|\n| [PRD-001](prd/PRD-001-x.md) | X | ${outcome} |\n`;

test("an outcome the product's graph already has is recognized", () => {
  assert.equal(alreadyProposed(graphWith(OUTCOME_FILE), OUTCOME_FILE), true);
  assert.equal(alreadyProposed(graphWith("outcomes/other.md"), OUTCOME_FILE), false);
  assert.equal(alreadyProposed(undefined, OUTCOME_FILE), false);
  assert.equal(alreadyProposed(`# Graph\n\nSee ${OUTCOME_FILE} later.\n`, OUTCOME_FILE), false, "only an Outcomes row counts");
  assert.equal(alreadyProposed(`| J-1 | Board | ${OUTCOME_FILE} |\n`, OUTCOME_FILE), false, "a row that is not a PRD's does not count");
});

const PROPOSAL = JSON.stringify({
  repository: PRODUCT,
  prd: { id: "PRD-001", title: "Tic Tac Toe" },
  jobs: [{ id: "J-1", title: "Board", criteria: ["A 3x3 board is shown."], requires: [], anchors: ["src/board.ts"] }],
});

function propose(o: { graph?: string; outcomeFile?: string; outcome?: string; reply?: string; caps?: RunCaps } = {}) {
  const prompts: string[] = [];
  const model = async (r: ModelRequest) => { prompts.push(r.prompt); return { output: o.reply ?? PROPOSAL, tokens: 3000, costUsd: 0.036 }; };
  const graphReads: string[] = [];
  return {
    prompts, graphReads,
    run: proposeForOutcome({
      outcomeFile: o.outcomeFile ?? OUTCOME_FILE,
      readOutcome: (f) => { assert.equal(f, o.outcomeFile ?? OUTCOME_FILE); return o.outcome ?? OUTCOME; },
      factoryRepository: FACTORY,
      readGraph: async (r) => { graphReads.push(r); return o.graph; },
      model,
      caps: o.caps ?? caps(),
      now: () => T0,
    }),
  };
}

test("an approved outcome becomes a checked patch for its product repository, from one metered call", async () => {
  const p = propose();
  const r = await p.run;
  assert.equal(r.ok, true, JSON.stringify(r));
  if (!r.ok) return;
  assert.equal(p.prompts.length, 1);
  assert.ok(p.prompts[0]!.includes("Tic Tac Toe"));
  assert.deepEqual(p.graphReads.every((g) => g === PRODUCT), true);
  assert.equal(r.patch.repository, PRODUCT);
  assert.equal(r.patch.outcome, OUTCOME_FILE);
  assert.deepEqual(r.usage, { calls: 1, tokens: 3000, costUsd: 0.036 });
});

test("an outcome already in the product's graph, or not an outcome file, is refused before the model is called", async () => {
  {
    const p = propose({ graph: graphWith(OUTCOME_FILE) });
    const r = await p.run;
    assert.deepEqual([r.ok, (r as any).reason], [false, PROPOSE_REFUSALS.alreadyProposed]);
    assert.equal(p.prompts.length, 0);
  }
  for (const f of ["outcomes/../graph.md", "graph.md", "outcomes/x.txt", "outcomes/sub/x.md", "/etc/passwd", "outcomes/.md"]) {
    const p = propose({ outcomeFile: f });
    const r = await p.run;
    assert.deepEqual([r.ok, (r as any).reason], [false, PROPOSE_REFUSALS.badOutcomePath], f);
    assert.equal(p.prompts.length, 0);
  }
  {
    const p = propose({ outcome: OUTCOME.replace(`Repository: ${PRODUCT}\n`, `Repository: ${FACTORY}\n`) });
    const r = await p.run;
    assert.deepEqual([r.ok, (r as any).reason], [false, REFUSALS.factoryRepository]);
    assert.equal(p.prompts.length, 0);
  }
});

test("a proposal the product owner's check refuses, or a call at a cap, is a refusal with the usage so far", async () => {
  {
    const r = await propose({ reply: "not json" }).run;
    assert.equal(r.ok, false);
    assert.equal(r.usage.calls, 1);
  }
  {
    const p = propose({ caps: caps({ deadline: T0 }) });
    const r = await p.run;
    assert.deepEqual([r.ok, (r as any).reason], [false, PROPOSE_REFUSALS.capReached]);
    assert.equal(p.prompts.length, 0);
  }
});

test("the product's graph is read from GitHub's API on main, and a missing one is none", async () => {
  const seen: { url: string; headers: Record<string, string> }[] = [];
  const read = githubGraphReader(async (url: string, init: any = {}) => {
    seen.push({ url, headers: init.headers ?? {} });
    return url.includes("tictactoe") ? new Response("# Graph\n", { status: 200 }) : new Response("{}", { status: 404 });
  });
  assert.equal(await read(PRODUCT), "# Graph\n");
  assert.equal(await read("tjgionet/empty"), undefined);
  assert.equal(seen[0]!.url, `https://api.github.com/repos/${PRODUCT}/contents/graph.md?ref=main`);
  assert.equal(seen[0]!.headers.accept, "application/vnd.github.raw+json");
  const failing = githubGraphReader(async () => new Response("{}", { status: 500 }));
  await assert.rejects(failing(PRODUCT));
});

// ---- the patch between the two jobs ----

const PATCH: ProductPatch = {
  repository: PRODUCT, outcome: OUTCOME_FILE, baseGraphSha256: null, title: "PRD-001: jobs for Tic Tac Toe",
  files: [{ path: "graph.md", content: "# Graph\n" }, { path: "prd/PRD-001-tic-tac-toe.md", content: "# PRD-001\n" }],
};

test("the patch crosses between the jobs intact, and anything else is refused", () => {
  const text = encodePatch(PATCH);
  assert.match(text, /^[A-Za-z0-9+/=]+$/, "one line, safe for a job output");
  assert.deepEqual(decodePatch(text), PATCH);
  const enc = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64");
  for (const bad of [
    "", "not base64!", enc(null), enc([]),
    `${encodePatch(PATCH).slice(0, 20)}\n${encodePatch(PATCH).slice(20)}`,
    enc({ ...PATCH, extra: 1 }),
    enc({ ...PATCH, repository: 5 }),
    enc({ ...PATCH, baseGraphSha256: "abc" }),
    enc({ ...PATCH, files: [{ path: "graph.md" }] }),
    enc({ ...PATCH, files: [{ path: "graph.md", content: "x", mode: "100755" }] }),
    enc({ ...PATCH, title: "" }),
  ]) {
    assert.throws(() => decodePatch(bad), bad.slice(0, 40));
  }
});

// ---- applying and merging ----

function writer(o: { apply?: () => Promise<string>; merges?: ({ status: "merged"; sha: string } | { status: "pending"; detail: string } | { status: "refused"; reason: any; detail: string })[] } = {}) {
  const log: string[] = [];
  const merges = [...(o.merges ?? [{ status: "merged" as const, sha: "d".repeat(40) }])];
  return {
    log,
    w: {
      granted: async () => ({ ok: true as const, repositories: [PRODUCT] }),
      apply: async (p: ProductPatch) => { log.push(`apply ${p.repository}`); return o.apply ? o.apply() : `https://github.com/${PRODUCT}/pull/7`; },
      merge: async (url: string) => { log.push(`merge ${url}`); return merges.shift() ?? { status: "pending" as const, detail: "still running" }; },
    },
  };
}

test("the gate applies the patch, waits while checks run, and merges", async () => {
  const sleeps: number[] = [];
  const x = writer({ merges: [{ status: "pending", detail: "test running" }, { status: "pending", detail: "test running" }, { status: "merged", sha: "d".repeat(40) }] });
  const r = await applyAndMerge({ writer: x.w as any, patch: PATCH, sleep: async (ms) => void sleeps.push(ms), attempts: 10, pollMs: 15000 });
  assert.deepEqual(r, { status: "merged", pr: `https://github.com/${PRODUCT}/pull/7`, sha: "d".repeat(40) });
  assert.deepEqual(x.log, ["apply tjgionet/tictactoe", ...Array(3).fill(`merge https://github.com/${PRODUCT}/pull/7`)]);
  assert.deepEqual(sleeps, [15000, 15000]);
});

test("a refused apply or merge stops at once; checks still running at the last attempt leave it pending", async () => {
  {
    const x = writer({ apply: async () => { throw new Error("graph_moved: propose again"); } });
    const r = await applyAndMerge({ writer: x.w as any, patch: PATCH, sleep: async () => {}, attempts: 5, pollMs: 1 });
    assert.equal(r.status, "refused");
    assert.match((r as any).detail, /graph_moved/);
    assert.deepEqual(x.log, ["apply tjgionet/tictactoe"]);
  }
  {
    const x = writer({ merges: [{ status: "refused", reason: "check_failed", detail: "test failed" }] });
    const r = await applyAndMerge({ writer: x.w as any, patch: PATCH, sleep: async () => {}, attempts: 5, pollMs: 1 });
    assert.deepEqual([r.status, (r as any).reason, (r as any).pr], ["refused", "check_failed", `https://github.com/${PRODUCT}/pull/7`]);
    assert.equal(x.log.length, 2);
  }
  {
    const x = writer({ merges: [] });
    const r = await applyAndMerge({ writer: x.w as any, patch: PATCH, sleep: async () => {}, attempts: 3, pollMs: 1 });
    assert.equal(r.status, "pending");
    assert.equal(x.log.filter((l) => l.startsWith("merge")).length, 3);
  }
});

// ---- the workflow ----

const WORKFLOW = new URL("../../.github/workflows/product-owner.yml", import.meta.url);

function jobBlock(text: string, name: string): string {
  const start = text.indexOf(`\n  ${name}:\n`);
  assert.ok(start >= 0, `job ${name}`);
  const rest = text.slice(start + 1);
  const next = rest.slice(1).search(/\n  [a-z-]+:\n/);
  return next < 0 ? rest : rest.slice(0, next + 1);
}

test("the workflow is owner-started for one outcome, and passes the consistency check", () => {
  assert.ok(existsSync(WORKFLOW));
  const text = readFileSync(WORKFLOW, "utf8");
  assert.deepEqual(checkWorkflowText("product-owner.yml", text), []);
  const on = text.slice(text.indexOf("\non:"), text.indexOf("\npermissions:"));
  assert.match(on, /workflow_dispatch:/);
  assert.match(on, /outcome:/);
  assert.doesNotMatch(on, /schedule|push:|pull_request|issue|workflow_run/);
  const top = text.slice(text.indexOf("\npermissions:"), text.indexOf("\njobs:")).trim().split("\n").slice(1).map((l) => l.trim()).filter(Boolean);
  assert.deepEqual(top, ["contents: read"]);
  assert.doesNotMatch(text, /secrets\./, "nothing secret is in GitHub");
  for (const line of text.split("\n").filter((l) => /^\s*(run:|-\s*run:)/.test(l) || /^\s{10,}\S/.test(l))) {
    assert.doesNotMatch(line, /\$\{\{\s*(inputs|github\.event)/, `an input reaches a script only through env: ${line.trim()}`);
  }
});

test("propose runs in factory-agents and cannot write; apply runs in factory-gate after it and cannot write here", () => {
  const text = readFileSync(WORKFLOW, "utf8");
  const propose = jobBlock(text, "propose");
  assert.match(propose, /environment: factory-agents/);
  assert.match(propose, /node src\/product-owner\/propose-cli\.ts/);
  assert.doesNotMatch(propose, /factory-gate|product-apply/);
  const apply = jobBlock(text, "apply");
  assert.match(apply, /environment: factory-gate/);
  assert.match(apply, /needs: propose/);
  assert.match(apply, /node src\/gate\/product-apply-cli\.ts/);
  assert.doesNotMatch(apply, /bedrock|FACTORY_MODEL_ID|propose-cli/i, "the gate never calls a model");
  for (const block of [propose, apply]) {
    const after = block.slice(block.indexOf("    permissions:")).split("\n").slice(1);
    const end = after.findIndex((l) => !/^ {6}\S/.test(l));
    const perms = after.slice(0, end < 0 ? after.length : end).map((l) => l.trim()).sort();
    assert.deepEqual(perms, ["contents: read", "id-token: write"]);
  }
});
