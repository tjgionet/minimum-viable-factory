// node src/product-owner/revise-cli.ts <outcomes/name.md>
// The revise job of .github/workflows/product-owner-revise.yml (J-103; ADR-0022, ADR-0023). Runs in factory-agents
// with the agents' AWS credentials and no write access. Reads the product's main and its records through GitHub's API
// with no credential, makes the product owner's one model call through the run's caps (none if no job has an open
// criteria challenge), and hands the checked revision to the gate's job as the step output "revision". Writes
// nothing anywhere else.
import { appendFileSync, readFileSync } from "node:fs";
import { capsFromEnv } from "../run/run.ts";
import { bedrockCliModel } from "../run/bedrock-cli.ts";
import { githubFileReader } from "../reviewer/review-run.ts";
import { githubApiCall, readRecords } from "../store/github-records.ts";
import { reviseForOutcome } from "./revise-run.ts";
import { encodeRevisionPatch } from "./revise.ts";

const env = process.env;
const need = (name: string) => {
  const v = env[name];
  if (v === undefined || v.trim() === "") throw new Error(`${name} is not set`);
  return v.trim();
};
const outcomeFile = process.argv[2] ?? "";
const now = () => new Date();
const fetch = globalThis.fetch as any;
const result = await reviseForOutcome({
  outcomeFile,
  readOutcome: (f) => readFileSync(new URL(`../../${f}`, import.meta.url), "utf8"),
  factoryRepository: need("GITHUB_REPOSITORY"),
  readFile: githubFileReader(fetch),
  readRecords: async (repository) => {
    const snap = await readRecords(githubApiCall(fetch, repository));
    return (f) => snap.texts.get(f);
  },
  model: bedrockCliModel({ modelId: need("FACTORY_MODEL_ID"), region: need("AWS_REGION"), maxTokens: 16000 }),
  caps: capsFromEnv(env, now()),
  now,
});

const usage = `${result.usage.calls} call, ${result.usage.tokens} tokens, $${result.usage.costUsd.toFixed(4)}`;
const summary = (text: string) => { if (env["GITHUB_STEP_SUMMARY"]) appendFileSync(env["GITHUB_STEP_SUMMARY"], text + "\n"); };
if (!result.ok) {
  console.log(`Refused: ${result.reason}: ${result.detail} (${usage})`);
  summary(`### Product owner revision: refused\n\n\`${result.reason}\`: ${result.detail}\n\nUsage: ${usage}`);
  process.exit(1);
}
const p = result.patch;
console.log(`Revised the criteria of ${p.jobs.join(", ")} in ${p.repository} ${p.prd} (${usage}).`);
summary([`### Product owner revision: ${p.jobs.join(", ")} in ${p.repository}`, "", `PRD: \`${p.prd}\``, "", `Usage: ${usage}`].join("\n"));
appendFileSync(need("GITHUB_OUTPUT"), `revision=${encodeRevisionPatch(p)}\n`);
