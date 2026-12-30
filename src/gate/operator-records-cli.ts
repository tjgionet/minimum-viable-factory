// node src/gate/operator-records-cli.ts   (PRODUCT, REPORT: base64 JSON)
// J-242 (ADR-0056): the gate records what the operator found in the records of the project whose work is stuck, checked whole first.
// The gate app's key is read into memory from Secrets Manager and never printed.
import { spawnSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { GATE_SECRET_ID } from "../../infra/stacks/factory-gate.ts";
import { operatorRecords } from "./operator-records.ts";

const env = process.env;
const need = (name: string) => {
  const v = env[name];
  if (v === undefined || v.trim() === "") throw new Error(`${name} is not set`);
  return v.trim();
};
const report: unknown = JSON.parse(Buffer.from(need("REPORT"), "base64").toString("utf8"));
const appId = Number(need("GATE_APP_ID"));
if (!Number.isInteger(appId) || appId <= 0) throw new Error("GATE_APP_ID is not an app ID");
const r = spawnSync("aws", ["secretsmanager", "get-secret-value", "--secret-id", GATE_SECRET_ID, "--region", need("AWS_REGION"),
  "--query", "SecretString", "--output", "text"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
if (r.status !== 0) throw new Error(`reading ${GATE_SECRET_ID} failed: ${(r.stderr || "").trim().split("\n")[0]}`);
const repository = need("PRODUCT");
const done = await operatorRecords({ fetch: globalThis.fetch as any, appId, privateKey: r.stdout, factoryRepository: need("GITHUB_REPOSITORY"), now: () => new Date() }).record({ repository, report });
const line = done.ok ? `Recorded what the operator found in ${repository}${done.commit ? `, records commit ${done.commit}` : ""}.` : `Refused (${done.reason}): ${done.detail}`;
console.log(line);
if (env["GITHUB_STEP_SUMMARY"]) appendFileSync(env["GITHUB_STEP_SUMMARY"], `${line}\n`);
if (!done.ok) process.exit(1);
