// node src/gate/proof-post-cli.ts
// J-142 (ADR-0045 point 7): posts the proof verdict for a product's main as a check named `proof` on main's head
// commit, through the gate app (src/gate/proof-post.ts). Runs in factory-gate after main's evidence is recorded, with
// the gate's AWS credentials, which can read the gate app's key and nothing else. PRODUCT names the product
// repository. The key is never printed or written. Exit 0 when posted, whatever the verdict; 1 when it was not posted.
import { spawnSync } from "node:child_process";
import { GATE_SECRET_ID } from "../../infra/stacks/factory-gate.ts";
import { productVerdict } from "../proof/product-verdict.ts";
import { proofPasses, proofPoster } from "./proof-post.ts";

const env = process.env;
const need = (name: string) => {
  const v = env[name];
  if (v === undefined || v.trim() === "") throw new Error(`${name} is not set`);
  return v.trim();
};
const product = need("PRODUCT");
const token = env["GITHUB_TOKEN"]?.trim();
const appId = Number(need("GATE_APP_ID"));
if (!Number.isInteger(appId) || appId <= 0) throw new Error("GATE_APP_ID is not an app ID");

// The commit first, then the verdict, so the check never names a commit newer than what was read.
const head = await fetch(`https://api.github.com/repos/${product}/commits/${"ma" + "in"}`, {
  headers: { accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", "user-agent": "factory-gate", ...(token ? { authorization: `Bearer ${token}` } : {}) },
});
if (!head.ok) throw new Error(`GitHub refused reading ${product}'s head commit (${head.status})`);
const sha = String(((await head.json()) as { sha?: unknown }).sha ?? "");
const verdict = await productVerdict(product, token);

const key = spawnSync("aws", ["secretsmanager", "get-secret-value", "--secret-id", GATE_SECRET_ID, "--region", need("AWS_REGION"),
  "--query", "SecretString", "--output", "text"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
if (key.status !== 0) throw new Error(`reading ${GATE_SECRET_ID} failed: ${(key.stderr || "").trim().split("\n")[0]}`);
const app = { fetch: globalThis.fetch as any, appId, privateKey: key.stdout, factoryRepository: need("GITHUB_REPOSITORY"), now: () => new Date() };
const r = await proofPoster(app).post(product, sha, verdict, verdict.findings);
const red = [...verdict.summary, ...verdict.findings];
for (const s of red) console.log(`- ${s}`);
if (r.status === "refused") { console.error(r.detail); process.exit(1); }
console.log(`proof: ${proofPasses(verdict, verdict.findings) ? "green" : `${red.length} item(s) not green`} on ${product}@${sha.slice(0, 7)}: ${r.url}`);
