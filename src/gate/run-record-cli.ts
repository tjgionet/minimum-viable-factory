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
  for (const r of runs) if (await recordRunOnce(store, r)) recorded.push(r.runId);
  return recorded;
});
const line = runs.map((r) => `${r.runId.split("#")[1]}: ${r.usage.calls} call(s), ${r.usage.tokens} tokens, $${r.usage.costUsd.toFixed(4)}${r.usage.unpricedCalls ? `, ${r.usage.unpricedCalls} unpriced` : ""}, ended ${r.endedBy}`).join("; ");
const said = `Recorded ${done.result.length} run record(s) in ${repository}${done.commit ? `, records commit ${done.commit}` : ""}: ${line}.`;
console.log(said);
if (env["GITHUB_STEP_SUMMARY"]) appendFileSync(env["GITHUB_STEP_SUMMARY"], `### Gate: run records\n\n${said}\n`);
