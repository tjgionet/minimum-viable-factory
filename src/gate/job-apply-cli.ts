// node src/gate/job-apply-cli.ts
// The gate jobs of .github/workflows/build-job.yml (J-106 slice; ADR-0022, ADR-0023). Run in factory-gate with the
// gate's AWS credentials, which can read the gate app's key and nothing else. Reads the patch an agent job handed over
// (PATCH), checks it again against the product's main, applies it as one pull request, and merges it: a tests patch
// at once, an implementation patch once its checks, including `test`, have passed.
// The key is read into memory from Secrets Manager and never printed or written.
import { spawnSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { decodeJobPatch } from "../build-job/job-patch.ts";
import { jobWriter } from "./job-writer.ts";
import { applyAndMerge } from "./product-apply.ts";
import { GATE_SECRET_ID } from "../../infra/stacks/factory-gate.ts";

const env = process.env;
const need = (name: string) => {
  const v = env[name];
  if (v === undefined || v.trim() === "") throw new Error(`${name} is not set`);
  return v.trim();
};
const patch = decodeJobPatch(need("PATCH"));
const appId = Number(need("GATE_APP_ID"));
if (!Number.isInteger(appId) || appId <= 0) throw new Error("GATE_APP_ID is not an app ID");

const r = spawnSync("aws", ["secretsmanager", "get-secret-value", "--secret-id", GATE_SECRET_ID, "--region", need("AWS_REGION"),
  "--query", "SecretString", "--output", "text"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
if (r.status !== 0) throw new Error(`reading ${GATE_SECRET_ID} failed: ${(r.stderr || "").trim().split("\n")[0]}`);
const privateKey = r.stdout;

const writer = jobWriter({ fetch: globalThis.fetch as any, appId, privateKey, factoryRepository: need("GITHUB_REPOSITORY"), now: () => new Date() });
const result = await applyAndMerge({
  writer, patch, attempts: 40, pollMs: 15_000,
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
});
const what = `${patch.job} ${patch.stage}`;
const line = result.status === "merged" ? `Merged ${what}: ${result.pr} as ${result.sha}.`
  : result.status === "pending" ? `Opened ${what}: ${result.pr}; not merged: ${result.detail}.`
  : `Refused ${what}${result.reason ? ` (${result.reason})` : ""}: ${result.detail}${result.pr ? ` (${result.pr})` : ""}`;
console.log(line);
if (env["GITHUB_STEP_SUMMARY"]) appendFileSync(env["GITHUB_STEP_SUMMARY"], `### Gate: ${patch.repository}\n\n${line}\n`);
process.exit(result.status === "merged" ? 0 : 1);
