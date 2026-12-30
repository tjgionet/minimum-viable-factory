// node src/gate/main-evidence-cli.ts
// J-111 (ADR-0032): records the latest CI run on a product's main as evidence for every job's test files, and opens or
// closes regression findings (src/gate/job-evidence.ts recordMain). Runs in factory-gate with the gate's AWS
// credentials, which can read the gate app's key and nothing else. PRODUCT names the product repository.
// The per-file reports of a failed check are read from the run's artifacts with GITHUB_TOKEN, the workflow's own token
// (the gate app has no actions permission; this works for a public product). The key is never printed or written.
// Exit 0 when recorded (or already recorded), 2 when main's checks are not finished yet (try again later), 1 otherwise.
import { spawnSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { GATE_SECRET_ID } from "../../infra/stacks/factory-gate.ts";
import { npmRegistry } from "../deps/npm-registry.ts";
import { checkProductPackages } from "../deps/product-packages.ts";
import { readPolicy } from "../deps/verify.ts";
import { jobEvidence } from "./job-evidence.ts";
import { readRunArtifact } from "../reviewer/screenshots.ts";
import { readArchitectureMandates } from "../enterprise/architecture.ts";
import { readEnterpriseMandates } from "../enterprise/mandates.ts";

const env = process.env;
const need = (name: string) => {
  const v = env[name];
  if (v === undefined || v.trim() === "") throw new Error(`${name} is not set`);
  return v.trim();
};
const product = need("PRODUCT");
const token = env["GITHUB_TOKEN"]?.trim();
const NAMES = { "test-report": ["unit.txt", "playwright.json"], "typecheck-report": ["typecheck.txt"] } as const;

const appId = Number(need("GATE_APP_ID"));
if (!Number.isInteger(appId) || appId <= 0) throw new Error("GATE_APP_ID is not an app ID");
const key = spawnSync("aws", ["secretsmanager", "get-secret-value", "--secret-id", GATE_SECRET_ID, "--region", need("AWS_REGION"),
  "--query", "SecretString", "--output", "text"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
if (key.status !== 0) throw new Error(`reading ${GATE_SECRET_ID} failed: ${(key.stderr || "").trim().split("\n")[0]}`);
const app = { fetch: globalThis.fetch as any, appId, privateKey: key.stdout, factoryRepository: need("GITHUB_REPOSITORY"), now: () => new Date() };
const result = await jobEvidence(app).recordMain({
  repository: product,
  // J-137, J-165: the enterprise requirements and the ADRs that bind products are checked on the product's main.
  mandates: [...readEnterpriseMandates(new URL("../../enterprise/", import.meta.url).pathname), ...readArchitectureMandates(new URL("../../adr/", import.meta.url).pathname)],
  // J-263: its packages, asked of npm with no credential.
  packages: (files) => checkProductPackages(files, npmRegistry(), readPolicy(new URL("../../verification/dependency-policy.json", import.meta.url).pathname), new Date()),
  readReports: async (runLink, artifact) => {
    const r = await readRunArtifact({ fetch: globalThis.fetch as any, runLink, artifact, names: NAMES[artifact], ...(token ? { token } : {}) });
    return r.ok ? r : { ok: false, detail: `${r.reason}: ${r.detail}` };
  },
});

let line: string;
if (result.ok) {
  line = `Recorded main at ${result.head} in ${product}: ${result.recorded.length} record(s)${result.commit ? `, records commit ${result.commit}` : " (already recorded)"}.`;
  for (const job of result.regressions) line += `\n- ${job} is no longer proven: regression finding opened`;
  for (const job of result.resolved) line += `\n- ${job} is proven again: its regression finding is closed`;
} else {
  line = `Refused (${result.reason}): ${result.detail}`;
}
console.log(line);
if (env["GITHUB_STEP_SUMMARY"]) appendFileSync(env["GITHUB_STEP_SUMMARY"], `### Gate records: main\n\n${line}\n`);
process.exit(result.ok ? 0 : result.reason === "check_missing" ? 2 : 1);
