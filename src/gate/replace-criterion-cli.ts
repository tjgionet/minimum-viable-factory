// node src/gate/replace-criterion-cli.ts
// J-127 (ADR-0042): records the owner's yes to a replacement a PRD states: PRODUCT, BY (the new criterion, J-n#m),
// REPLACES (the criterion it replaces). The one confirming is GITHUB_ACTOR, and only the owner may. Runs in
// factory-gate with the gate's AWS credentials, which can read the gate app's key and nothing else.
import { spawnSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { GATE_SECRET_ID } from "../../infra/stacks/factory-gate.ts";
import { productRecords } from "./product-records.ts";
import { confirmReplacement } from "./replace-criterion.ts";

const env = process.env;
const need = (name: string) => {
  const v = env[name];
  if (v === undefined || v.trim() === "") throw new Error(`${name} is not set`);
  return v.trim();
};
const product = need("PRODUCT");
const by = need("BY");
const replaces = need("REPLACES");
if (!/^J-[0-9]{1,6}#[0-9]{1,3}$/.test(by) || !/^J-[0-9]{1,6}#[0-9]{1,3}$/.test(replaces)) throw new Error("BY and REPLACES are criteria, J-n#m");
const appId = Number(need("GATE_APP_ID"));
if (!Number.isInteger(appId) || appId <= 0) throw new Error("GATE_APP_ID is not an app ID");
const key = spawnSync("aws", ["secretsmanager", "get-secret-value", "--secret-id", GATE_SECRET_ID, "--region", need("AWS_REGION"),
  "--query", "SecretString", "--output", "text"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
if (key.status !== 0) throw new Error(`reading ${GATE_SECRET_ID} failed: ${(key.stderr || "").trim().split("\n")[0]}`);
const app = { fetch: globalThis.fetch as any, appId, privateKey: key.stdout, factoryRepository: need("GITHUB_REPOSITORY"), now: () => new Date() };
const owner = need("GITHUB_REPOSITORY").split("/")[0]!;
const records = productRecords(app);
const ctx = await records.open(product);
const done = await records.append(ctx, `${by} replaces ${replaces} (owner)`, (store) => confirmReplacement(store, { by, replaces, actor: need("GITHUB_ACTOR"), owner }));
const line = done.result.ok ? `Confirmed: ${by} replaces ${replaces} in ${product}${done.commit ? `, records commit ${done.commit}` : ""}.` : `Refused: ${done.result.detail}.`;
console.log(line);
if (env["GITHUB_STEP_SUMMARY"]) appendFileSync(env["GITHUB_STEP_SUMMARY"], `### Gate: replacement\n\n${line}\n`);
process.exit(done.result.ok ? 0 : 1);
