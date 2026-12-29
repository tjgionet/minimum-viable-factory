// node src/reviewer/merge-cli.ts outcomes/<name>.md
// J-110 (ADR-0030): the reporter's job, in factory-agents. Reads the product's graph, PRD and records, merges exact
// duplicates in its own copy, leaves stale findings out (J-112), and asks the reporter, in one metered call through its strict tool, which of the
// remaining open design findings say the same thing. Hands the groups to the gate's job as the step output "merge";
// writes nothing anywhere.
import { endedBy, githubLedger, outcomeProduct } from "../run/run-ledger.ts";
import { appendFileSync, readFileSync } from "node:fs";
import { capsFromEnv } from "../run/run.ts";
import { requireBudget } from "../run/budget-check.ts";
import { bedrockCliModel } from "../run/bedrock-cli.ts";
import { githubFileReader } from "./review-run.ts";
import { githubApiCall, readRecords } from "../store/github-records.ts";
import { githubChangedSince } from "../store/github-compare.ts";
import { MERGE_RUN_REFUSALS, proposeMergesForOutcome } from "./merge-run.ts";
import { REPORTER_TOOL } from "./reporter.ts";
import { encodeMergePatch } from "./merge-patch.ts";

const env = process.env;
const need = (name: string) => {
  const v = env[name];
  if (v === undefined || v.trim() === "") throw new Error(`${name} is not set`);
  return v.trim();
};
const outcomeFile = process.argv[2] ?? "";
const now = () => new Date();
// J-124: every call this run makes is counted, and the run record handed to the gate's ledger step.
const ledgerCaps = capsFromEnv(env, now());
const month = await requireBudget({ env, product: outcomeProduct(outcomeFile), now: now() });
const ledger = githubLedger({ env, role: "reporter", month, modelId: need("FACTORY_MODEL_ID"), model: bedrockCliModel({ modelId: need("FACTORY_MODEL_ID"), region: need("AWS_REGION"), maxTokens: 4000, tool: REPORTER_TOOL }), caps: ledgerCaps, now, ...((outcomeProduct(outcomeFile)) ? { repository: (outcomeProduct(outcomeFile))! } : {}) });
const result = await proposeMergesForOutcome({
  outcomeFile,
  readOutcome: (f) => readFileSync(new URL(`../../${f}`, import.meta.url), "utf8"),
  factoryRepository: need("GITHUB_REPOSITORY"),
  readFile: githubFileReader(globalThis.fetch as any, env["RECORDS_READ_TOKEN"]),
  readRecords: async (repository) => {
    const snap = await readRecords(githubApiCall(globalThis.fetch as any, repository, env["RECORDS_READ_TOKEN"]));
    return (f) => snap.texts.get(f);
  },
  model: ledger.model,
  caps: ledgerCaps,
  now,
  // Stale findings are left out (J-112): what changed on the product's default branch since each finding's run.
  changedSince: (repository) => githubChangedSince(githubApiCall(globalThis.fetch as any, repository, env["RECORDS_READ_TOKEN"]), "HEAD"),
});
ledger.cameTo(result);
ledger.finish(endedBy(result));
const usage = `${result.usage.calls} call(s), ${result.usage.tokens} tokens, $${result.usage.costUsd.toFixed(4)}`;
const summary = (text: string) => { if (env["GITHUB_STEP_SUMMARY"]) appendFileSync(env["GITHUB_STEP_SUMMARY"], text + "\n"); };
if (!result.ok) {
  console.log(`Refused: ${result.reason}: ${result.detail} (${usage})`);
  summary(`### Reporter: ${result.reason === MERGE_RUN_REFUSALS.nothingToMerge ? "nothing to merge" : "refused"}\n\n\`${result.reason}\`: ${result.detail}\n\nUsage: ${usage}`);
  process.exit(result.reason === MERGE_RUN_REFUSALS.nothingToMerge ? 0 : 1);
}
const merged = result.patch.groups.reduce((n, g) => n + g.length - 1, 0);
const line = `Code merges ${result.exact} exact duplicate(s); the reporter proposes ${result.patch.groups.length} group(s) of the ${result.shown} left, merging ${merged} more (${usage}).`;
console.log(line);
for (const g of result.patch.groups) console.log(`  ${g.join(" + ")}`);
summary(`### Reporter: ${result.patch.repository}\n\n${line}`);
if (env["GITHUB_OUTPUT"]) appendFileSync(env["GITHUB_OUTPUT"], `merge=${encodeMergePatch(result.patch)}\n`);
