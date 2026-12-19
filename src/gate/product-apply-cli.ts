// node src/gate/product-apply-cli.ts
// The apply job of .github/workflows/product-owner.yml (J-102, ADR-0022, ADR-0023). Runs in factory-gate with the
// gate's AWS credentials, which can read the gate app's key and nothing else. Reads the patch the propose job handed
// over (PATCH), checks it again, applies it to its product repository and merges it once its checks pass.
// The key is read into memory from Secrets Manager and never printed or written.
import { spawnSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { decodePatch } from "../product-owner/propose-run.ts";
import { productWriter } from "./product-writer.ts";
import { applyAndMerge } from "./product-apply.ts";
import { GATE_SECRET_ID } from "../../infra/stacks/factory-gate.ts";

const env = process.env;
const need = (name: string) => {
  const v = env[name];
  if (v === undefined || v.trim() === "") throw new Error(`${name} is not set`);
  return v.trim();
};
const patch = decodePatch(need("PATCH"));
const appId = Number(need("GATE_APP_ID"));
if (!Number.isInteger(appId) || appId <= 0) throw new Error("GATE_APP_ID is not an app ID");

const r = spawnSync("aws", ["secretsmanager", "get-secret-value", "--secret-id", GATE_SECRET_ID, "--region", need("AWS_REGION"),
  "--query", "SecretString", "--output", "text"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
if (r.status !== 0) throw new Error(`reading ${GATE_SECRET_ID} failed: ${(r.stderr || "").trim().split("\n")[0]}`);
const privateKey = r.stdout;

const writer = productWriter({ fetch: globalThis.fetch as any, appId, privateKey, factoryRepository: need("GITHUB_REPOSITORY"), now: () => new Date() });
const result = await applyAndMerge({
  writer, patch, attempts: 40, pollMs: 15_000,
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
});
const line = result.status === "merged" ? `Merged ${result.pr} as ${result.sha}.`
  : result.status === "pending" ? `Opened ${result.pr}; not merged yet: ${result.detail}.`
  : `Refused${result.reason ? ` (${result.reason})` : ""}: ${result.detail}${result.pr ? ` (${result.pr})` : ""}`;
console.log(line);
if (env["GITHUB_STEP_SUMMARY"]) appendFileSync(env["GITHUB_STEP_SUMMARY"], `### Gate: ${patch.repository}\n\n${line}\n`);
process.exit(result.status === "merged" ? 0 : 1);
