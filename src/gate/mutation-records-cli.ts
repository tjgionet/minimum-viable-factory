// node src/gate/mutation-records-cli.ts <folder of reports>
// J-172: merges the shards' reports and records them in PRODUCT's records, in factory-gate, with the gate's AWS
// credentials, which can read the gate app's key and nothing else. The key is never printed or written.
import { spawnSync } from "node:child_process";
import { appendFileSync, globSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { GATE_SECRET_ID } from "../../infra/stacks/factory-gate.ts";
import { mergeReports } from "../measure/mutation.ts";
import { checkReport } from "../store/mutation-runs.ts";
import { mutationRecords } from "./mutation-records.ts";

const need = (name: string) => {
  const v = process.env[name];
  if (v === undefined || v.trim() === "") throw new Error(`${name} is not set`);
  return v.trim();
};
const dir = process.argv[2] ?? "";
const report = mergeReports(globSync("**/*.json", { cwd: dir }).sort().map((f) => checkReport(JSON.parse(readFileSync(join(dir, f), "utf8")))));
const appId = Number(need("GATE_APP_ID"));
if (!Number.isInteger(appId) || appId <= 0) throw new Error("GATE_APP_ID is not an app ID");
const key = spawnSync("aws", ["secretsmanager", "get-secret-value", "--secret-id", GATE_SECRET_ID, "--region", need("AWS_REGION"),
  "--query", "SecretString", "--output", "text"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
if (key.status !== 0) throw new Error(`reading ${GATE_SECRET_ID} failed: ${(key.stderr || "").trim().split("\n")[0]}`);
const r = await mutationRecords({ fetch: globalThis.fetch as any, appId, privateKey: key.stdout, factoryRepository: need("GITHUB_REPOSITORY"), now: () => new Date() })
  .record({ repository: need("PRODUCT"), report });
const line = r.ok ? `Mutation run at ${report.commit}: ${report.tried} of ${report.total} changes tried, ${report.noticed} noticed, ${report.invalid} refused by the type check, ${report.missed.length} missed.` : `Refused (${r.reason}): ${r.detail}`;
console.log(line);
const code = (s: string) => `\`${s.replaceAll("`", "'").replaceAll("|", "\\|")}\``;
const summary = process.env["GITHUB_STEP_SUMMARY"];
if (summary) appendFileSync(summary, `### ${line}\n\n${report.missed.length === 0 ? "" : `| Where | The code | The change no test noticed |\n|---|---|---|\n${report.missed.map((m) => `| ${m.path}:${m.line} | ${code(m.before)} | ${code(m.after)} |`).join("\n")}\n`}`);
process.exit(r.ok ? 0 : 1);
