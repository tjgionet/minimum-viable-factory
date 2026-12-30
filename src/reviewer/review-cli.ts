// node src/reviewer/review-cli.ts <outcomes/name.md>
// The reviewer's run for one outcome whose jobs are in its product's graph (J-103; ADR-0022, ADR-0012 rule 6). Runs
// in factory-agents with the agents' AWS credentials. Makes the reviewer's one model call through the run's caps and
// reports the checked challenges in the log and the step summary. Writes nothing anywhere: it hands what it reviewed
// and the checked challenges to the gate's job as the step output "review" (src/reviewer/review-patch.ts), and the
// gate records them in the product's records (src/gate/challenge-records.ts). It reads the product's records and
// tests with no credential, and does not read a job ADR-0025 holds; the summary lists the challenges waiting for the
// owner, by ID. If every job is held it calls no model, hands on nothing and ends without failing.
import { factoryConstraints } from "../planning/constraints.ts";
import { endedBy, githubLedger, outcomeProduct } from "../run/run-ledger.ts";
import { githubPlanningContext, type PlanningContext } from "../planning/locked-tests.ts";
import { appendFileSync, readFileSync } from "node:fs";
import { capsFromEnv } from "../run/run.ts";
import { requireBudget } from "../run/budget-check.ts";
import { bedrockCliModel } from "../run/bedrock-cli.ts";
import { githubFileReader, githubTestsReader, reviewForOutcome, REVIEW_RUN_REFUSALS } from "./review-run.ts";
import { githubApiCall, readRecords } from "../store/github-records.ts";
import { holdsSummary } from "./rounds.ts";
import { encodeReviewPatch } from "./review-patch.ts";

const env = process.env;
const need = (name: string) => {
  const v = env[name];
  if (v === undefined || v.trim() === "") throw new Error(`${name} is not set`);
  return v.trim();
};
const outcomeFile = process.argv[2] ?? "";
const now = () => new Date();
// J-123 (ADR-0040): the product's locked tests, indexed, for the agent to read; what it read is printed below.
let planned: PlanningContext | undefined;
// J-124: every call this run makes is counted, and the run record handed to the gate's ledger step.
const ledgerCaps = capsFromEnv(env, now());
const month = await requireBudget({ env, product: outcomeProduct(outcomeFile), now: now() });
const ledger = githubLedger({ env, role: "reviewer", month, modelId: need("FACTORY_MODEL_ID"), model: bedrockCliModel({ modelId: need("FACTORY_MODEL_ID"), region: need("AWS_REGION"), maxTokens: 16000 }), caps: ledgerCaps, now, ...((outcomeProduct(outcomeFile)) ? { repository: (outcomeProduct(outcomeFile))! } : {}) });
const result = await reviewForOutcome({
  planning: async (repository: string) => (planned = await githubPlanningContext(globalThis.fetch as any, repository, process.env["RECORDS_READ_TOKEN"])),
  // J-130 (ADR-0044): the constraints every product must keep, from this repository's enterprise/ and adr/.
  constraints: factoryConstraints(new URL("../../", import.meta.url)),
  outcomeFile,
  everyRule: true,
  readOutcome: (f) => readFileSync(new URL(`../../${f}`, import.meta.url), "utf8"),
  factoryRepository: need("GITHUB_REPOSITORY"),
  readFile: githubFileReader(globalThis.fetch as any, process.env["RECORDS_READ_TOKEN"]),
  readRecords: async (repository) => {
    const snap = await readRecords(githubApiCall(globalThis.fetch as any, repository, process.env["RECORDS_READ_TOKEN"]));
    return (f) => snap.texts.get(f);
  },
  hasTests: githubTestsReader(globalThis.fetch as any, process.env["RECORDS_READ_TOKEN"]),
  model: ledger.model,
  caps: ledgerCaps,
  now,
});

ledger.cameTo(result);
ledger.finish(endedBy(result));
const usage = `${result.usage.calls} call(s), ${result.usage.tokens} tokens, $${result.usage.costUsd.toFixed(4)}`;
if (planned) console.log(`Planning: ${planned.index.length} locked test file(s) indexed; read ${planned.reads.length}${planned.reads.length > 0 ? `: ${planned.reads.join(", ")}` : ""}${planned.refused.length > 0 ? `; refused ${planned.refused.join(", ")}` : ""}.`);
const summary = (text: string) => { if (env["GITHUB_STEP_SUMMARY"]) appendFileSync(env["GITHUB_STEP_SUMMARY"], text + "\n"); };
const cell = (s: string) => s.replace(/\|/g, "\\|");
const holds = holdsSummary(result.skipped, result.waiting);
for (const w of result.waiting) console.log(`  waiting for the owner: ${w.id} (${w.job}): ${w.missing}`);
if (!result.ok) {
  console.log(`Refused: ${result.reason}: ${result.detail} (${usage})`);
  summary([`### Reviewer: ${result.reason === REVIEW_RUN_REFUSALS.nothingToReview ? "nothing to review" : "refused"}`, "",
    `\`${result.reason}\`: ${result.detail}`, "", ...holds, `Usage: ${usage}`].join("\n"));
  process.exit(result.reason === REVIEW_RUN_REFUSALS.nothingToReview ? 0 : 1);
}
console.log(`Reviewed ${result.jobs.length} jobs in ${result.repository} ${result.prd}: ${result.challenges.length} challenge(s) (${usage}).`);
for (const c of result.challenges) console.log(`  ${c.job}: ${c.missing} (${c.why})`);
if (result.items !== undefined) console.log(`Checklist: ${result.items} item(s) answered.`);
for (const c of result.leftOut ?? []) console.log(`  left out, the plan already replaces what it names (J-235): ${c.job}: ${c.missing}`);
summary([`### Reviewer: ${result.challenges.length} challenge(s) on ${result.repository} ${result.prd}`, "", `Usage: ${usage}`, "",
  `Read: ${result.jobs.map((j) => j.id).join(", ")}`, "", ...holds,
  "| Job | Missing | Why |", "|---|---|---|",
  ...result.challenges.map((c) => `| ${c.job} | ${cell(c.missing)} | ${cell(c.why)} |`),
  ...((result.leftOut ?? []).length > 0 ? ["", "Left out, because the plan already replaces what each one names (J-235):", "", ...result.leftOut!.map((c) => `- ${c.job}: ${c.missing}`)] : [])].join("\n"));
const review = encodeReviewPatch({ repository: result.repository, outcome: outcomeFile, prd: result.prd, jobs: result.jobs, challenges: result.challenges });
if (env["GITHUB_OUTPUT"]) appendFileSync(env["GITHUB_OUTPUT"], `review=${review}\n`);
