// node src/gate/revision-apply-cli.ts
// The apply job of .github/workflows/product-owner-revise.yml (J-103; ADR-0022, ADR-0023). Runs in factory-gate with
// the gate's AWS credentials, which can read the gate app's key and nothing else. Reads the revision the revise job
// handed over (REVISION), checks it again against the product's main and records (src/gate/revision-writer.ts),
// applies it to its product repository as one pull request and merges it once its checks pass.
// The key is read into memory from Secrets Manager and never printed or written.
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { decodeRevisionPatch } from "../product-owner/revise.ts";
import { revisionWriter } from "./revision-writer.ts";
import { applyAndMerge } from "./product-apply.ts";
import { recordWorkLine } from "./agent-work-records.ts";
import { GATE_SECRET_ID } from "../../infra/stacks/factory-gate.ts";

const env = process.env;
const need = (name: string) => {
  const v = env[name];
  if (v === undefined || v.trim() === "") throw new Error(`${name} is not set`);
  return v.trim();
};
const patch = decodeRevisionPatch(need("REVISION"));
const appId = Number(need("GATE_APP_ID"));
if (!Number.isInteger(appId) || appId <= 0) throw new Error("GATE_APP_ID is not an app ID");

const r = spawnSync("aws", ["secretsmanager", "get-secret-value", "--secret-id", GATE_SECRET_ID, "--region", need("AWS_REGION"),
  "--query", "SecretString", "--output", "text"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
if (r.status !== 0) throw new Error(`reading ${GATE_SECRET_ID} failed: ${(r.stderr || "").trim().split("\n")[0]}`);
const privateKey = r.stdout;

const app = { fetch: globalThis.fetch as any, appId, privateKey, factoryRepository: need("GITHUB_REPOSITORY"), now: () => new Date() };
// The patch's outcome is a file in outcomes/ (decodeRevisionPatch), read from this checkout of the factory's main.
const writer = revisionWriter({ ...app, outcome: (file) => (existsSync(file) ? readFileSync(file, "utf8") : undefined) });
const result = await applyAndMerge({
  writer, patch, attempts: 40, pollMs: 15_000,
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
});
const line = result.status === "merged" ? `Merged ${result.pr} as ${result.sha}: revised ${patch.jobs.join(", ")}.`
  : result.status === "pending" ? `Opened ${result.pr}; not merged yet: ${result.detail}.`
  : `Refused${result.reason ? ` (${result.reason})` : ""}: ${result.detail}${result.pr ? ` (${result.pr})` : ""}`;
console.log(line);
if (env["GITHUB_STEP_SUMMARY"]) appendFileSync(env["GITHUB_STEP_SUMMARY"], `### Gate: revision of ${patch.prd} in ${patch.repository}\n\n${line}\n`);
if (result.status !== "merged") process.exit(1);
// The agent's version (ADR-0029, J-107), computed by the gate from the role and the pinned model.
const work = await recordWorkLine(app, env["AGENT_MODEL"], { repository: patch.repository, role: "reviser", jobs: patch.jobs, what: `revision pull request ${result.pr}` });
console.log(work);
if (env["GITHUB_STEP_SUMMARY"]) appendFileSync(env["GITHUB_STEP_SUMMARY"], `\n${work}\n`);
