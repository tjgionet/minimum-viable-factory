// node src/gate/design-records-cli.ts <record|dismiss|merge>
// J-109 (ADR-0026): the gate's writes of the design reviewer's records, in factory-gate with the gate's AWS
// credentials, which can read the gate app's key and nothing else (src/gate/design-records.ts).
//   record:  records the reviews the design reviewer's job handed over as DESIGN, checked again against the records.
//   dismiss: dismisses one open design finding, for the owner only, with a reason. PRODUCT, FINDING, REASON; the one
//            dismissing is GITHUB_ACTOR, the user who started the workflow.
//   merge:   merges the product's open design findings (J-110, ADR-0030): code's exact duplicates, then the groups the
//            reporter's job handed over as MERGE, checked again; all in one records commit.
// The key is read into memory from Secrets Manager and never printed or written.
import { spawnSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { GATE_SECRET_ID } from "../../infra/stacks/factory-gate.ts";
import { designRecords } from "./design-records.ts";
import { decodeDesignPatch } from "../reviewer/design-patch.ts";
import { decodeMergePatch } from "../reviewer/merge-patch.ts";

const env = process.env;
const need = (name: string) => {
  const v = env[name];
  if (v === undefined || v.trim() === "") throw new Error(`${name} is not set`);
  return v.trim();
};
const action = process.argv[2];
if (action !== "record" && action !== "dismiss" && action !== "merge") throw new Error("the action is record, dismiss or merge");
const patch = action === "record" ? decodeDesignPatch(need("DESIGN")) : undefined;
const mergePatch = action === "merge" ? decodeMergePatch(need("MERGE")) : undefined;
const appId = Number(need("GATE_APP_ID"));
if (!Number.isInteger(appId) || appId <= 0) throw new Error("GATE_APP_ID is not an app ID");

const r = spawnSync("aws", ["secretsmanager", "get-secret-value", "--secret-id", GATE_SECRET_ID, "--region", need("AWS_REGION"),
  "--query", "SecretString", "--output", "text"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
if (r.status !== 0) throw new Error(`reading ${GATE_SECRET_ID} failed: ${(r.stderr || "").trim().split("\n")[0]}`);
const app = { fetch: globalThis.fetch as any, appId, privateKey: r.stdout, factoryRepository: need("GITHUB_REPOSITORY"), now: () => new Date() };

let line: string;
let ok: boolean;
if (action === "record") {
  const result = await designRecords(app).record(patch!);
  ok = result.ok;
  line = result.ok
    ? `Recorded the design review of ${patch!.reviews.map((x) => x.job).join(", ")} in ${patch!.repository}: ${result.findings.length} finding(s) waiting for the owner${result.commit ? `, records commit ${result.commit}` : ""}.` +
      result.findings.map((id) => `\n- ${id}`).join("")
    : `Refused (${result.reason}): ${result.detail}`;
} else if (action === "merge") {
  const result = await designRecords(app).merge(mergePatch!);
  ok = result.ok;
  const n = (ms: { merged: string[] }[]) => ms.reduce((k, m) => k + m.merged.length, 0);
  line = result.ok
    ? `Merged ${mergePatch!.repository}'s design findings: ${n(result.exact)} exact duplicate(s) by code, ${n(result.reporter)} by the reporter's groups${result.commit ? `, records commit ${result.commit}` : ""}.`
    : `Refused (${result.reason}): ${result.detail}`;
} else {
  const product = need("PRODUCT");
  const result = await designRecords(app).dismiss({ repository: product, finding: need("FINDING"), by: need("GITHUB_ACTOR"), reason: need("REASON") });
  ok = result.ok;
  line = result.ok ? `Dismissed design finding ${env["FINDING"]?.trim()} in ${product}${result.commit ? `, records commit ${result.commit}` : ""}.` : `Refused (${result.reason}): ${result.detail}`;
}
console.log(line);
if (env["GITHUB_STEP_SUMMARY"]) appendFileSync(env["GITHUB_STEP_SUMMARY"], `### Gate: design ${action}\n\n${line}\n`);
if (!ok) process.exit(1);
