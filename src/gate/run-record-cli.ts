// node src/gate/run-record-cli.ts
// J-124: records the run records the agent jobs of this workflow run handed over (RUNS: base64 lines, one per agent
// job, separated by spaces; RUN_REPOSITORIES: the product, as each agent job named it, the first given is used), in the product's records, each once. Runs in factory-gate
// with the gate's AWS credentials, which can read the gate app's key and nothing else; the key is never printed.
// A run record that is not this workflow run's is refused. Nothing to record is not an error.
import { spawnSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { GATE_SECRET_ID } from "../../infra/stacks/factory-gate.ts";
import { productRecords } from "./product-records.ts";
import { isThisWorkflowRun, recordRunOnce } from "./run-records.ts";
import { decodeRunRecord } from "../run/run-ledger.ts";
import { recordTraceFindings, traceAgentVersion, traceCompleteness } from "../run/trace.ts";

const env = process.env;
const need = (name: string) => {
  const v = env[name];
  if (v === undefined || v.trim() === "") throw new Error(`${name} is not set`);
  return v.trim();
};
const runs = (env["RUNS"] ?? "").split(/\s+/).filter((s) => s !== "").map(decodeRunRecord);
const repository = (env["RUN_REPOSITORIES"] ?? "").split(/\s+/).find((s) => s !== "") ?? "";
if (runs.length === 0 || repository === "") {
  console.log("No run record to record.");
  process.exit(0);
}
for (const r of runs) if (!isThisWorkflowRun(r.runId, env)) throw new Error(`${r.runId} is not this workflow run's`);
// J-403 (ADR-0008, J-107): the gate sets each trace's agent version itself, from the role the run ID names and the model
// the trace records; it never takes a version from the agent job. A role or model it cannot version leaves the trace
// without one, so the trace is incomplete and a finding says so.
for (const r of runs) {
  const role = r.runId.split("#")[1] ?? "";
  if (r.traces) r.traces = r.traces.map((t) => {
    const { agentVersion: _ignored, ...rest } = t;
    void _ignored;
    try { return t.modelId ? { ...rest, agentVersion: traceAgentVersion(role, t.modelId) } : rest; } catch { return rest; }
  });
}
const appId = Number(need("GATE_APP_ID"));
if (!Number.isInteger(appId) || appId <= 0) throw new Error("GATE_APP_ID is not an app ID");
const key = spawnSync("aws", ["secretsmanager", "get-secret-value", "--secret-id", GATE_SECRET_ID, "--region", need("AWS_REGION"),
  "--query", "SecretString", "--output", "text"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
if (key.status !== 0) throw new Error(`reading ${GATE_SECRET_ID} failed: ${(key.stderr || "").trim().split("\n")[0]}`);
const app = { fetch: globalThis.fetch as any, appId, privateKey: key.stdout, factoryRepository: need("GITHUB_REPOSITORY"), now: () => new Date() };
const records = productRecords(app);
const ctx = await records.open(repository);
const done = await records.append(ctx, `run records of ${env["GITHUB_RUN_ID"]}`, async (store) => {
  const recorded: string[] = [];
  // J-403: completeness is computed every run, and each incomplete trace of a newly recorded run is a finding.
  for (const r of runs) if (await recordRunOnce(store, r)) { recorded.push(r.runId); await recordTraceFindings(store, r); }
  return recorded;
});
const line = runs.map((r) => `${r.runId.split("#")[1]}: ${r.usage.calls} call(s), ${r.usage.tokens} tokens, $${r.usage.costUsd.toFixed(4)}${r.usage.unpricedCalls ? `, ${r.usage.unpricedCalls} unpriced` : ""}, ended ${r.endedBy}`).join("; ");
const traces = runs.flatMap((r) => r.traces ?? []);
const completeness = traceCompleteness(traces);
const traced = traces.length === 0 ? "no traces" : `trace completeness ${(completeness.rate * 100).toFixed(0)}% of ${traces.length}${completeness.incomplete.length ? `; incomplete: ${completeness.incomplete.map((i) => `${i.intentId} (${i.missing.slice(0, 3).join(", ")})`).join("; ")}` : ""}`;
const said = `Recorded ${done.result.length} run record(s) in ${repository}${done.commit ? `, records commit ${done.commit}` : ""}: ${line}; ${traced}.`;
console.log(said);
if (env["GITHUB_STEP_SUMMARY"]) appendFileSync(env["GITHUB_STEP_SUMMARY"], `### Gate: run records\n\n${said}\n`);
