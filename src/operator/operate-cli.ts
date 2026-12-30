// node src/operator/operate-cli.ts
// J-242 (ADR-0056): the operator's job, in factory-agents. It looks at every project with a budget that the owner has not stopped,
// takes the first cause of stuck work that is not reported yet, and hands what it finds to the gate as the step output "report". It
// writes nothing, and has no credential to. With nothing new that is stuck, or no budget of its own left, it calls no model.
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { jobFilePaths, parseProductJobs, prdFiles, productStore } from "../build-job/product-jobs.ts";
import { BUDGETS_FILE } from "../run/budget-check.ts";
import { readBudgets } from "../run/budget.ts";
import { bedrockCliModel } from "../run/bedrock-cli.ts";
import { capsFromEnv } from "../run/run.ts";
import { endedBy, githubLedger } from "../run/run-ledger.ts";
import { isStopped, parseRunsDecisions, RUNS_PATH } from "../run/runs-control.ts";
import { githubApiCall, readRecords } from "../store/github-records.ts";
import { heldTests } from "../store/held-tests.ts";
import { operatorReports } from "../store/operator-reports.ts";
import { isTestPath } from "../build-job/job-patch.ts";
import { requireBudget } from "./budget.ts";
import { operate } from "./operate.ts";
import { sightOf } from "./sight.ts";
import { stuckWork } from "./stuck.ts";

const env = process.env, now = () => new Date();
const need = (name: string) => {
  const v = env[name];
  if (v === undefined || v.trim() === "") throw new Error(`${name} is not set`);
  return v.trim();
};
const say = (text: string) => { console.log(text); if (env["GITHUB_STEP_SUMMARY"]) appendFileSync(env["GITHUB_STEP_SUMMARY"], `${text}\n\n`); };
const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
const factory = need("GITHUB_REPOSITORY"), token = need("RECORDS_READ_TOKEN"), at = mkdtempSync(join(tmpdir(), "operator-"));

const month = await requireBudget({ env, factory, now: now() });
const stops = existsSync(RUNS_PATH) ? parseRunsDecisions(readFileSync(RUNS_PATH, "utf8")) : [];
const products = [...new Map(readBudgets(BUDGETS_FILE).map((b) => [b.product.toLowerCase(), b.product])).values()].filter((p) => !isStopped(stops, p));
let next: (NonNullable<Awaited<ReturnType<typeof stuckIn>>> & { product: string }) | undefined;
for (const [i, product] of products.entries()) {
  try {
    const read = await stuckIn(product, join(at, String(i)));
    if (read !== undefined) { next = { ...read, product }; break; }
    say(`${product}: nothing is stuck that is not reported already.`);
  } catch (e) { say(`${product} could not be read: ${(e as Error).message}`); }
}
// One cause in one run: the next run takes the next.
if (next === undefined) process.exit(0);
const { product, stuck, runs, dir, testText } = next, caps = capsFromEnv(env, now()), modelId = need("FACTORY_MODEL_ID");
const ledger = githubLedger({ env, role: "operator", month, modelId, model: bedrockCliModel({ modelId, region: need("AWS_REGION"), maxTokens: 8000 }), caps, now, repository: product });
const r = await operate({
  stuck, testText, model: ledger.model, caps, now, sight: sightOf({ checkouts: [{ repository: product, dir }, { repository: factory, dir: process.cwd() }], runs: runs.map((x) => x.runId), fetch: globalThis.fetch as any, token }),
  about: [
    { label: "the repositories you may read", content: `${product} (the product)\n${factory} (this factory: its agents' instructions, its gate and its workflows are in src/ and .github/, its decisions in adr/)` },
    { label: `the files of ${product}`, content: git("-C", dir, "ls-files").slice(0, 20_000) },
    { label: "the last runs, newest first", content: runs.map((x) => `${x.runId} ${x.startedAt.toISOString()}: ${x.endedBy}${x.cap === undefined ? "" : ` (${x.cap})`}${x.error === undefined ? "" : `: ${x.error}`}`).join("\n") || "None is recorded." },
  ],
});
// Its first call did not fit what is left of its budget: nothing was spent, and nothing is recorded each time that happens.
if (r.report === undefined && r.usage.calls === 0) { say(`Not started: ${r.refused!.detail}.`); process.exit(0); }
const result = r.refused === undefined ? { ok: true } : { ok: false, ...r.refused };
ledger.cameTo(result);
ledger.finish(endedBy(result));
const f = r.report?.found;
say(`### ${product}: ${stuck.title}\n\n${f === undefined ? `The cause was not found: ${r.report?.missing ?? r.refused!.detail}` : `Why: ${f.why}\n\nProposed (${f.place}): ${f.proposal}`}\n\n${r.usage.calls} call(s), ${r.usage.tokens} tokens, $${r.usage.costUsd.toFixed(4)}`);
if (r.report !== undefined && env["GITHUB_OUTPUT"]) appendFileSync(env["GITHUB_OUTPUT"], `product=${product}\nreport=${Buffer.from(JSON.stringify(r.report)).toString("base64")}\n`);

/** The first cause of this project that no report is of, with its checkout and its last runs. */
async function stuckIn(product: string, dir: string) {
  git("clone", "--quiet", "--depth", "1", `https://github.com/${product}.git`, dir);
  const file = (path: string) => (existsSync(join(dir, path)) ? readFileSync(join(dir, path), "utf8") : undefined);
  const graph = file("graph.md");
  if (graph === undefined) return undefined;
  const texts = new Map(prdFiles(graph).map((p) => [p, file(p)]));
  for (const p of jobFilePaths(graph, texts.values())) texts.set(p, file(p));
  const snap = await readRecords(githubApiCall(globalThis.fetch as any, product, token));
  const store = await productStore(parseProductJobs(graph, (p) => texts.get(p)), (f) => snap.texts.get(f));
  const reported = new Set((await operatorReports(store)).map((r) => r.cause));
  const stuck = (await stuckWork({ store, tested: async (j) => existsSync(join(dir, "tests", j)), now: now() })).find((s) => !reported.has(s.cause));
  if (stuck === undefined) return undefined;
  // J-253: a job's tests reach main with its code, so until then its test is read where it was accepted.
  const held = stuck.test === undefined ? undefined : (await heldTests(store)).get(stuck.jobs[0]!);
  const testText = stuck.test === undefined || !isTestPath(stuck.test.file) ? undefined : file(stuck.test.file) ?? (held === undefined ? undefined : await textAt(product, held.commit, stuck.test.file));
  return { stuck, testText, dir, runs: (await store.listRuns()).sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime()).slice(0, 15) };
}

/** A file of the product at a commit that is not on its main; undefined if it cannot be read. */
async function textAt(product: string, commit: string, path: string): Promise<string | undefined> {
  if (!/^[0-9a-f]{40}$/.test(commit)) return undefined;
  const res = await fetch(`https://api.github.com/repos/${product}/contents/${path.split("/").map(encodeURIComponent).join("/")}?ref=${commit}`, { headers: { accept: "application/vnd.github.raw+json", "user-agent": "factory", authorization: `Bearer ${token}` } });
  return res.ok ? await res.text() : undefined;
}
