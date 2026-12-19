// node src/reviewer/review-cli.ts <outcomes/name.md>
// The reviewer's run for one outcome whose jobs are in its product's graph (J-103; ADR-0022, ADR-0012 rule 6). Runs
// in factory-agents with the agents' AWS credentials. Makes the reviewer's one model call through the run's caps and
// reports the checked challenges in the log and the step summary. Writes nothing anywhere: it hands what it reviewed
// and the checked challenges to the gate's job as the step output "review" (src/reviewer/review-patch.ts), and the
// gate records them in the product's records (src/gate/challenge-records.ts).
import { appendFileSync, readFileSync } from "node:fs";
import { capsFromEnv } from "../run/run.ts";
import { bedrockCliModel } from "../run/bedrock-cli.ts";
import { githubFileReader, reviewForOutcome } from "./review-run.ts";
import { encodeReviewPatch } from "./review-patch.ts";

const env = process.env;
const need = (name: string) => {
  const v = env[name];
  if (v === undefined || v.trim() === "") throw new Error(`${name} is not set`);
  return v.trim();
};
const outcomeFile = process.argv[2] ?? "";
const now = () => new Date();
const result = await reviewForOutcome({
  outcomeFile,
  readOutcome: (f) => readFileSync(new URL(`../../${f}`, import.meta.url), "utf8"),
  factoryRepository: need("GITHUB_REPOSITORY"),
  readFile: githubFileReader(globalThis.fetch as any),
  model: bedrockCliModel({ modelId: need("FACTORY_MODEL_ID"), region: need("AWS_REGION"), maxTokens: 8000 }),
  caps: capsFromEnv(env, now()),
  now,
});

const usage = `${result.usage.calls} call, ${result.usage.tokens} tokens, $${result.usage.costUsd.toFixed(4)}`;
const summary = (text: string) => { if (env["GITHUB_STEP_SUMMARY"]) appendFileSync(env["GITHUB_STEP_SUMMARY"], text + "\n"); };
const cell = (s: string) => s.replace(/\|/g, "\\|");
if (!result.ok) {
  console.log(`Refused: ${result.reason}: ${result.detail} (${usage})`);
  summary(`### Reviewer: refused\n\n\`${result.reason}\`: ${result.detail}\n\nUsage: ${usage}`);
  process.exit(1);
}
console.log(`Reviewed ${result.jobs.length} jobs in ${result.repository} ${result.prd}: ${result.challenges.length} challenge(s) (${usage}).`);
for (const c of result.challenges) console.log(`  ${c.job}: ${c.missing} (${c.why})`);
summary([`### Reviewer: ${result.challenges.length} challenge(s) on ${result.repository} ${result.prd}`, "", `Usage: ${usage}`, "",
  "| Job | Missing | Why |", "|---|---|---|",
  ...result.challenges.map((c) => `| ${c.job} | ${cell(c.missing)} | ${cell(c.why)} |`)].join("\n"));
const review = encodeReviewPatch({ repository: result.repository, outcome: outcomeFile, prd: result.prd, jobs: result.jobs, challenges: result.challenges });
if (env["GITHUB_OUTPUT"]) appendFileSync(env["GITHUB_OUTPUT"], `review=${review}\n`);
