// Run by .github/workflows/send-backs.yml: applies the owner's send-backs on this factory's main to the products' records
// (src/gate/send-backs.ts, J-179). The gate app's key is read into memory from Secrets Manager and never printed.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { GATE_SECRET_ID } from "../../infra/stacks/factory-gate.ts";
import { applyReplacements } from "./replace-criterion.ts";
import { applySendBacks, applyTogether } from "./send-backs.ts";

const env = process.env;
const need = (name: string) => {
  const v = env[name];
  if (v === undefined || v.trim() === "") throw new Error(`${name} is not set`);
  return v.trim();
};
const read = (name: string) => { const file = new URL(`../../enterprise/${name}.json`, import.meta.url); return existsSync(file) ? readFileSync(file, "utf8") : undefined; };
const sendBacks = read("send-backs"), answers = read("answers"), replacements = read("replacements");
if (sendBacks === undefined && answers === undefined && replacements === undefined) {
  console.log("No send-back was ever decided.");
} else {
  const appId = Number(need("GATE_APP_ID"));
  if (!Number.isInteger(appId) || appId <= 0) throw new Error("GATE_APP_ID is not an app ID");
  const r = spawnSync("aws", ["secretsmanager", "get-secret-value", "--secret-id", GATE_SECRET_ID, "--region", need("AWS_REGION"),
    "--query", "SecretString", "--output", "text"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  if (r.status !== 0) throw new Error(`reading ${GATE_SECRET_ID} failed: ${(r.stderr || "").trim().split("\n")[0]}`);
  const app = { fetch: globalThis.fetch as any, appId, privateKey: r.stdout, factoryRepository: need("GITHUB_REPOSITORY"), now: () => new Date() }, log = (line: string) => console.log(line);
  const done = await applySendBacks(app, sendBacks, log), together = await applyTogether(app, answers, log), yes = await applyReplacements(app, replacements, log);
  console.log(`Sent back ${done.sent.length}; answered together ${together.done.length}; new rules approved ${yes.done.length}; failed ${done.failed.length + together.failed.length + yes.failed.length}.`);
  if (done.failed.length + together.failed.length + yes.failed.length > 0) process.exit(1);
}
