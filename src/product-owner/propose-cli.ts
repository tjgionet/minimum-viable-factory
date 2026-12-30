// node src/product-owner/propose-cli.ts <outcomes/name.md>
// The propose job of .github/workflows/product-owner.yml (J-102, ADR-0022, ADR-0023). Runs in factory-agents with
// the agents' AWS credentials. Makes the product owner's one model call through the run's caps, and hands the checked
// patch to the gate's job as the step output "patch". Writes nothing anywhere else.
import { factoryConstraints } from "../planning/constraints.ts";
import { endedBy, githubLedger, outcomeProduct } from "../run/run-ledger.ts";
import { githubPlanningContext, type PlanningContext } from "../planning/locked-tests.ts";
import { appendFileSync, readFileSync } from "node:fs";
import { capsFromEnv } from "../run/run.ts";
import { requireBudget } from "../run/budget-check.ts";
import { bedrockCliModel } from "../run/bedrock-cli.ts";
import { encodePatch, githubGraphReader, proposeForOutcome } from "./propose-run.ts";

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
const ledger = githubLedger({ env, role: "product-owner", month, modelId: need("FACTORY_MODEL_ID"), model: bedrockCliModel({ modelId: need("FACTORY_MODEL_ID"), region: need("AWS_REGION"), maxTokens: 16000 }), caps: ledgerCaps, now, ...((outcomeProduct(outcomeFile)) ? { repository: (outcomeProduct(outcomeFile))! } : {}) });
const result = await proposeForOutcome({
  planning: async (repository: string) => (planned = await githubPlanningContext(globalThis.fetch as any, repository, process.env["RECORDS_READ_TOKEN"])),
  // J-130 (ADR-0044): the constraints every product must keep, from this repository's enterprise/ and adr/.
  constraints: factoryConstraints(new URL("../../", import.meta.url)),
  outcomeFile,
  mapped: true,
  promised: true,
  readOutcome: (f) => readFileSync(new URL(`../../${f}`, import.meta.url), "utf8"),
  factoryRepository: need("GITHUB_REPOSITORY"),
  readGraph: githubGraphReader(globalThis.fetch as any),
  model: ledger.model,
  caps: ledgerCaps,
  now,
});

ledger.cameTo(result);
ledger.finish(endedBy(result));
const usage = `${result.usage.calls} call(s), ${result.usage.tokens} tokens, $${result.usage.costUsd.toFixed(4)}`;
if (planned) console.log(`Planning: ${planned.index.length} locked test file(s) indexed; read ${planned.reads.length}${planned.reads.length > 0 ? `: ${planned.reads.join(", ")}` : ""}${planned.refused.length > 0 ? `; refused ${planned.refused.join(", ")}` : ""}.`);
const summary = (text: string) => { if (env["GITHUB_STEP_SUMMARY"]) appendFileSync(env["GITHUB_STEP_SUMMARY"], text + "\n"); };
if (!result.ok) {
  console.log(`Refused: ${result.reason}: ${result.detail} (${usage})`);
  summary(`### Product owner: refused\n\n\`${result.reason}\`: ${result.detail}\n\nUsage: ${usage}`);
  process.exit(1);
}
const p = result.proposal;
console.log(`Proposed ${p.prd.id} "${p.prd.title}" for ${p.repository}: ${p.jobs.length} jobs (${usage}).`);
for (const j of p.jobs) console.log(`  ${j.id} ${j.title} (requires ${j.requires.join(", ") || "none"}; ${j.criteria.length} criteria)`);
summary([`### Product owner: ${p.prd.id} for ${p.repository}`, "", `Usage: ${usage}`, "",
  "| Job | Title | Requires | Criteria |", "|---|---|---|---|",
  ...p.jobs.map((j) => `| ${j.id} | ${j.title.replace(/\|/g, "\\|")} | ${j.requires.join(", ")} | ${j.criteria.length} |`)].join("\n"));
appendFileSync(need("GITHUB_OUTPUT"), `patch=${encodePatch(result.patch)}\n`);
