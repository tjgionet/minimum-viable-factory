// node src/gate/first-version-cli.ts <report.json>
// J-249: takes the version the owner liked as PRODUCT's first, for JOB, in factory-gate, with the gate's AWS credentials, which
// can read the gate app's key and nothing else. The key is never printed or written.
import { spawnSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { readArchitectureMandates } from "../enterprise/architecture.ts";
import { readEnterpriseMandates } from "../enterprise/mandates.ts";
import { mandateOwners, readWaivers, waiversFor } from "../enterprise/waivers.ts";
import { GATE_SECRET_ID } from "../../infra/stacks/factory-gate.ts";
import { firstVersionRecords } from "./first-version.ts";

const need = (name: string) => {
  const v = process.env[name];
  if (v === undefined || v.trim() === "") throw new Error(`${name} is not set`);
  return v.trim();
};
const report = JSON.parse(readFileSync(process.argv[2] ?? "", "utf8"));
const appId = Number(need("GATE_APP_ID"));
if (!Number.isInteger(appId) || appId <= 0) throw new Error("GATE_APP_ID is not an app ID");
const key = spawnSync("aws", ["secretsmanager", "get-secret-value", "--secret-id", GATE_SECRET_ID, "--region", need("AWS_REGION"),
  "--query", "SecretString", "--output", "text"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
if (key.status !== 0) throw new Error(`reading ${GATE_SECRET_ID} failed: ${(key.stderr || "").trim().split("\n")[0]}`);
// J-260: the requirements and decisions that bind products, and the owner's waivers, from this repository.
const enterprise = new URL("../../enterprise/", import.meta.url).pathname, adr = new URL("../../adr/", import.meta.url).pathname;
const waivers = readWaivers(join(enterprise, "waivers.json"), mandateOwners(enterprise, adr));
const must = { mandates: [...readEnterpriseMandates(enterprise), ...readArchitectureMandates(adr)], waived: (product: string, now: Date) => waiversFor(waivers, product, now) };
const r = await firstVersionRecords({ fetch: globalThis.fetch as any, appId, privateKey: key.stdout, factoryRepository: need("GITHUB_REPOSITORY"), now: () => new Date() }, must)
  .record({ repository: need("PRODUCT"), job: need("JOB"), report });
const line = r.ok ? `${need("JOB")} is ${need("PRODUCT")}'s first version.` : `Refused (${r.reason}): ${r.detail}`;
console.log(line);
if (process.env["GITHUB_STEP_SUMMARY"]) appendFileSync(process.env["GITHUB_STEP_SUMMARY"], `### ${line}\n`);
process.exit(r.ok ? 0 : 1);
