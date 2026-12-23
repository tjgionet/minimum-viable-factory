// node src/gate/test-change-cli.ts
// J-125 (ADR-0041): the gate checks a product's tests pull request (PRODUCT, PR: its number) against the rules a test
// may change under, and merges it only if a rule allows every changed file, recording the rule and its evidence. A
// change no rule allows waits for the owner (nothing is merged). Runs in factory-gate with the gate's AWS credentials,
// which can read the gate app's key and nothing else; the product's type-check report is read with GITHUB_TOKEN.
import { spawnSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { GATE_SECRET_ID } from "../../infra/stacks/factory-gate.ts";
import { gateAppClient, mergePull, readCheckRuns, readPullFiles, readPullMetadata } from "./product-writer.ts";
import { productRecords } from "./product-records.ts";
import { checkTestChange, type ChangedFile } from "./test-change.ts";
import { recordTestChange, testChangeFacts } from "./test-change-facts.ts";
import { PRODUCT_CHECKS, prdFiles } from "../build-job/product-jobs.ts";
import { readRunArtifact } from "../reviewer/screenshots.ts";

const env = process.env;
const need = (name: string) => {
  const v = env[name];
  if (v === undefined || v.trim() === "") throw new Error(`${name} is not set`);
  return v.trim();
};
const product = need("PRODUCT");
const number = need("PR");
if (!/^[0-9]{1,9}$/.test(number)) throw new Error("PR is not a pull request number");
const appId = Number(need("GATE_APP_ID"));
if (!Number.isInteger(appId) || appId <= 0) throw new Error("GATE_APP_ID is not an app ID");
const key = spawnSync("aws", ["secretsmanager", "get-secret-value", "--secret-id", GATE_SECRET_ID, "--region", need("AWS_REGION"),
  "--query", "SecretString", "--output", "text"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
if (key.status !== 0) throw new Error(`reading ${GATE_SECRET_ID} failed: ${(key.stderr || "").trim().split("\n")[0]}`);
const app = { fetch: globalThis.fetch as any, appId, privateKey: key.stdout, factoryRepository: need("GITHUB_REPOSITORY"), now: () => new Date() };
const say = (line: string) => { console.log(line); if (env["GITHUB_STEP_SUMMARY"]) appendFileSync(env["GITHUB_STEP_SUMMARY"], `### Gate: test change\n\n${line}\n`); };

const c = await gateAppClient(app).repositoryClient(product);
const pr = await readPullMetadata(c, number);
const prUrl = `https://github.com/${product}/pull/${number}`;
if (pr.state !== "open" || pr.base.ref !== "main" || !pr.head.repo || pr.head.repo.full_name.toLowerCase() !== product.toLowerCase()) {
  say(`Refused ${prUrl}: it is not an open pull request to main from a branch of ${product}.`);
  process.exit(1);
}
const files: ChangedFile[] = [];
for (const f of await readPullFiles(c, number)) {
  const status = (["added", "modified", "removed", "renamed"].includes(f.status) ? f.status : "modified") as ChangedFile["status"];
  const before = (await c.read(f.filename, "main"))?.text;
  const after = (await c.read(f.filename, pr.head.sha))?.text;
  files.push({ path: f.filename, status, ...(before !== undefined ? { before } : {}), ...(after !== undefined ? { after } : {}) });
}
const graph = (await c.read("graph.md", "main"))?.text ?? "";
const prds: string[] = [];
for (const p of prdFiles(graph)) { const t = (await c.read(p, "main"))?.text; if (t) prds.push(t); }

// The product's latest type check on main, for test files with errors in themselves.
let typecheckText = "";
const mainSha = ((await (await c.call("/commits/main")).json()) as { sha: string }).sha;
const mainChecks = await readCheckRuns((p) => c.call(p), mainSha);
const tc = mainChecks.ok ? (mainChecks.runs as { name: string; conclusion: string | null; html_url?: string }[]).find((r) => r.name === "typecheck") : undefined;
if (tc && tc.conclusion !== "success" && tc.html_url) {
  const token = env["GITHUB_TOKEN"]?.trim();
  const a = await readRunArtifact({ fetch: globalThis.fetch as any, runLink: tc.html_url, artifact: "typecheck-report", names: ["typecheck.txt"], ...(token ? { token } : {}) });
  if (a.ok) typecheckText = a.files["typecheck.txt"] ?? "";
}

const records = productRecords(app);
const ctx = await records.open(product);
const now = new Date();
const decision = await records.append(ctx, `test change check ${prUrl}`, async (store) => {
  const facts = await testChangeFacts(store, { prds, requiredChecks: PRODUCT_CHECKS, now, typecheckText });
  return checkTestChange(files, facts);
});
const d = decision.result;
if (!d.ok) { say(`Waits for the owner: ${prUrl}: ${d.detail}.`); process.exit(1); }

// The checks at the pull request's head: typecheck must pass; test must pass unless every changed file belongs to an
// unproven job (its tests fail until its code exists).
const head = await readCheckRuns((p) => c.call(p), pr.head.sha);
if (!head.ok) { say(`Not yet: ${head.detail}.`); process.exit(2); }
const runs = head.runs as { name: string; status: string; conclusion: string | null }[];
const unprovenOnly = d.rules.every((r) => r.rule === "own-unproven" || r.rule === "new-file");
for (const name of ["typecheck", ...(unprovenOnly ? [] : ["test"])]) {
  const r = runs.find((x) => x.name === name);
  if (!r || r.status !== "completed") { say(`Not yet: waiting for ${name} on ${prUrl}.`); process.exit(2); }
  if (r.conclusion !== "success") { say(`Refused ${prUrl}: ${name} ended ${r.conclusion}.`); process.exit(1); }
}
const merged = await mergePull(c, number, pr.head.sha);
if (!merged.ok) { say(`Refused ${prUrl}: GitHub refused the merge (${merged.status}).`); process.exit(1); }
const sha = ((await merged.json()) as { sha: string }).sha;
const rec = await records.append(await records.open(product), `test change ${prUrl}`, (store) => recordTestChange(store, { pr: prUrl, commit: sha, rules: d.rules, at: now }));
say(`Merged ${prUrl} as ${sha}: ${d.rules.map((r) => `${r.path} (${r.rule}: ${r.evidence})`).join("; ")}${rec.commit ? `; records commit ${rec.commit}` : ""}.`);
