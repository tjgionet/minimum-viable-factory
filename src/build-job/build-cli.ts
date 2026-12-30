// node src/build-job/build-cli.ts <tests|implementation>
// The agent jobs of .github/workflows/build-job.yml (J-106 slice; ADR-0022, ADR-0023, ADR-0012). Run in
// factory-agents with the agents' AWS credentials and no write access. Reads the product repository (PRODUCT) at its
// main, and its records (src/store/github-records.ts) through GitHub's API with no credential, builds the stage in
// turns through the run's caps (J-113, ADR-0031), and hands the checked patch to the gate's job as the step output
// "patch" (empty when the stage is skipped), the job as "job", and the paths the builder read as "reads"
// (encodeReads), which the gate records with its work. Writes nothing anywhere else.
import { endedBy, githubLedger, outcomeProduct } from "../run/run-ledger.ts";
import { appendFileSync } from "node:fs";
import { capsFromEnv } from "../run/run.ts";
import { requireBudget } from "../run/budget-check.ts";
import { bedrockCliModel } from "../run/bedrock-cli.ts";
import { BUILD_OUTPUT_TOKENS, FILES_TOOL, proposeStage } from "./build-job.ts";
import { gitSnapshot } from "./git-snapshot.ts";
import { encodeJobPatch, encodeReads } from "./job-patch.ts";
import { githubApiCall, readRecords } from "../store/github-records.ts";
import { heldIn } from "./held.ts";
import { githubChangedSince } from "../store/github-compare.ts";

const env = process.env;
const need = (name: string) => {
  const v = env[name];
  if (v === undefined || v.trim() === "") throw new Error(`${name} is not set`);
  return v.trim();
};
const stage = process.argv[2];
if (stage !== "tests" && stage !== "implementation") throw new Error("the stage is tests or implementation");
const repository = need("PRODUCT");
// The job this step of the factory builds, or the one its tests stage chose.
const expected = env["JOB"]?.trim();
const now = () => new Date();
const github = githubApiCall(globalThis.fetch as any, repository, process.env["RECORDS_READ_TOKEN"]);
const records = await readRecords(github);
const held = await heldIn(records.texts);
const snapshot = gitSnapshot(repository, { held });
// J-124: every call this run makes is counted, and the run record handed to the gate's ledger step.
const ledgerCaps = capsFromEnv(env, now());
const month = await requireBudget({ env, product: repository, now: now() });
const ledger = githubLedger({ env, role: stage, month, modelId: need("FACTORY_MODEL_ID"), model: bedrockCliModel({ modelId: need("FACTORY_MODEL_ID"), region: need("AWS_REGION"), maxTokens: BUILD_OUTPUT_TOKENS, tool: FILES_TOOL }), caps: ledgerCaps, now, ...((repository) ? { repository: (repository)! } : {}) });
let result;
try {
  result = await proposeStage({
    stage,
    repository,
    factoryRepository: need("GITHUB_REPOSITORY"),
    snapshot: { ...snapshot, records: (f) => records.texts.get(f) },
    ...(expected ? { job: expected } : {}),
    model: ledger.model,
    caps: ledgerCaps,
    now,
    changedSince: githubChangedSince(github, snapshot.sha),
  });
} finally {
  snapshot.dispose();
}

ledger.cameTo(result);
ledger.finish(endedBy(result));
const usage = `${result.usage.calls} call(s), ${result.usage.tokens} tokens, ${result.usage.cacheReadTokens ?? 0} read from cache, $${result.usage.costUsd.toFixed(4)}`;
const summary = (text: string) => { if (env["GITHUB_STEP_SUMMARY"]) appendFileSync(env["GITHUB_STEP_SUMMARY"], text + "\n"); };
// What the builder read, and what it was refused, is shown on every run that called the model (ADR-0031 points 5, 7).
const reads = "reads" in result ? result.reads ?? [] : [];
const refusedReads = "refusedReads" in result ? result.refusedReads ?? [] : [];
if ("reads" in result) {
  const line = `Read ${reads.length} file(s)${reads.length ? `: ${reads.join(", ")}` : ""}; refused ${refusedReads.length}${refusedReads.length ? `: ${refusedReads.join(", ")}` : ""}.`;
  console.log(line);
  summary(line);
}
if (!result.ok) {
  console.log(`Refused: ${result.reason}: ${result.detail} (${usage})`);
  summary(`### ${stage}: refused\n\n\`${result.reason}\`: ${result.detail}\n\nUsage: ${usage}`);
  process.exit(1);
}
if (result.status === "skipped") {
  console.log(`Skipped ${stage} for ${result.job}: ${result.detail}`);
  summary(`### ${stage} for ${result.job}: skipped\n\n${result.detail}`);
  appendFileSync(need("GITHUB_OUTPUT"), `job=${result.job}\npatch=\n`);
} else {
  const files = result.patch.files.map((f) => f.path);
  console.log(`Proposed ${stage} for ${result.job} in ${repository} at ${result.patch.baseSha}: ${files.join(", ")} (${usage}).`);
  summary([`### ${stage} for ${result.job} in ${repository}`, "", `Usage: ${usage}`, "", ...files.map((f) => `- \`${f}\``)].join("\n"));
  appendFileSync(need("GITHUB_OUTPUT"), `job=${result.job}\npatch=${encodeJobPatch(result.patch)}\nreads=${encodeReads(reads)}\n`);
}
