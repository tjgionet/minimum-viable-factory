// node src/gate/product-ready-cli.ts   (OUTCOME, GATE_APP_ID, GITHUB_TOKEN)
// The ready job of .github/workflows/product-owner.yml, a project's first paid run (J-180, ADR-0049 point 6): in
// factory-gate, before the job that pays. Fails when a setup step is left. Calls no model and writes nothing.
import { spawnSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { GATE_SECRET_ID } from "../../infra/stacks/factory-gate.ts";
import { outcomeProduct } from "../run/run-ledger.ts";
import { projectSteps } from "../run/project-steps.ts";
import { gateAppClient } from "./product-writer.ts";

const env = process.env;
const need = (name: string) => {
  const v = env[name];
  if (v === undefined || v.trim() === "") throw new Error(`${name} is not set`);
  return v.trim();
};
const repository = outcomeProduct(need("OUTCOME"));
if (repository === undefined) throw new Error("the outcome names no project repository (ADR-0022)");
const appId = Number(need("GATE_APP_ID"));
if (!Number.isInteger(appId) || appId <= 0) throw new Error("GATE_APP_ID is not an app ID");
const r = spawnSync("aws", ["secretsmanager", "get-secret-value", "--secret-id", GATE_SECRET_ID, "--region", need("AWS_REGION"),
  "--query", "SecretString", "--output", "text"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
if (r.status !== 0) throw new Error(`reading ${GATE_SECRET_ID} failed: ${(r.stderr || "").trim().split("\n")[0]}`);

const granted = await gateAppClient({ fetch: globalThis.fetch as any, appId, privateKey: r.stdout, factoryRepository: need("GITHUB_REPOSITORY"), now: () => new Date() }).granted();
if (!granted.ok) throw new Error(granted.detail);
const steps = await projectSteps({
  fetch: globalThis.fetch as any, repository, token: need("GITHUB_TOKEN"),
  gateApp: granted.repositories.some((g) => g.toLowerCase() === repository.toLowerCase()),
});
const left = steps.filter((s) => s.done !== true).map((s) => s.id);
const line = left.length === 0 ? `${repository} is ready.` : `Not started: ${repository} still needs ${left.join(", ")} (SETUP.md 5.3 and 5.4). Nothing was spent.`;
console.log(line);
if (env["GITHUB_STEP_SUMMARY"]) appendFileSync(env["GITHUB_STEP_SUMMARY"], `### Setup\n\n${line}\n`);
process.exit(left.length === 0 ? 0 : 1);
