// node src/product-owner/revise-cli.ts <outcomes/name.md>
// The revise job of .github/workflows/product-owner-revise.yml (J-103; ADR-0022, ADR-0023). Runs in factory-agents
// with the agents' AWS credentials and no write access. Reads the product's main and its records through GitHub's API
// with no credential, makes the product owner's one model call through the run's caps (none if no job has an open
// criteria challenge), and hands the checked revision to the gate's job as the step output "revision". Writes
// nothing anywhere else. It does not revise a job ADR-0025 holds; the summary lists the challenges waiting for the
// owner, by ID. If every challenged job waits for the owner it calls no model and ends without failing.
import { endedBy, githubLedger, outcomeProduct } from "../run/run-ledger.ts";
import { githubPlanningContext, type PlanningContext } from "../planning/locked-tests.ts";
import { appendFileSync, readFileSync } from "node:fs";
import { capsFromEnv } from "../run/run.ts";
import { requireBudget } from "../run/budget-check.ts";
import { bedrockCliModel } from "../run/bedrock-cli.ts";
import { githubFileReader } from "../reviewer/review-run.ts";
import { githubApiCall, readRecords } from "../store/github-records.ts";
import { reviseForOutcome, REVISE_RUN_REFUSALS } from "./revise-run.ts";
import { githubTestsReader } from "../reviewer/review-run.ts";
import { holdsSummary } from "../reviewer/rounds.ts";
import { encodeRevisionPatch } from "./revise.ts";
import { encodeSettlement } from "./settle.ts";

const env = process.env;
const need = (name: string) => {
  const v = env[name];
  if (v === undefined || v.trim() === "") throw new Error(`${name} is not set`);
  return v.trim();
};
const outcomeFile = process.argv[2] ?? "";
const now = () => new Date();
const fetch = globalThis.fetch as any;
// J-123 (ADR-0040): the product's locked tests, indexed, for the agent to read; what it read is printed below.
let planned: PlanningContext | undefined;
// J-124: every call this run makes is counted, and the run record handed to the gate's ledger step.
const ledgerCaps = capsFromEnv(env, now());
const month = await requireBudget({ env, product: outcomeProduct(outcomeFile), now: now() });
const ledger = githubLedger({ env, role: "reviser", month, modelId: need("FACTORY_MODEL_ID"), model: bedrockCliModel({ modelId: need("FACTORY_MODEL_ID"), region: need("AWS_REGION"), maxTokens: 16000 }), caps: ledgerCaps, now, ...((outcomeProduct(outcomeFile)) ? { repository: (outcomeProduct(outcomeFile))! } : {}) });
const result = await reviseForOutcome({
  planning: async (repository: string) => (planned = await githubPlanningContext(globalThis.fetch as any, repository, process.env["RECORDS_READ_TOKEN"])),
  outcomeFile,
  readOutcome: (f) => readFileSync(new URL(`../../${f}`, import.meta.url), "utf8"),
  factoryRepository: need("GITHUB_REPOSITORY"),
  readFile: githubFileReader(fetch, process.env["RECORDS_READ_TOKEN"]),
  readRecords: async (repository) => {
    const snap = await readRecords(githubApiCall(fetch, repository, process.env["RECORDS_READ_TOKEN"]));
    return (f) => snap.texts.get(f);
  },
  hasTests: githubTestsReader(fetch, process.env["RECORDS_READ_TOKEN"]),
  model: ledger.model,
  caps: ledgerCaps,
  now,
});

ledger.cameTo(result);
ledger.finish(endedBy(result));
const usage = `${result.usage.calls} call(s), ${result.usage.tokens} tokens, $${result.usage.costUsd.toFixed(4)}`;
if (planned) console.log(`Planning: ${planned.index.length} locked test file(s) indexed; read ${planned.reads.length}${planned.reads.length > 0 ? `: ${planned.reads.join(", ")}` : ""}${planned.refused.length > 0 ? `; refused ${planned.refused.join(", ")}` : ""}.`);
const summary = (text: string) => { if (env["GITHUB_STEP_SUMMARY"]) appendFileSync(env["GITHUB_STEP_SUMMARY"], text + "\n"); };
const holds = holdsSummary(result.skipped, result.waiting);
for (const w of result.waiting) console.log(`  waiting for the owner: ${w.id} (${w.job}): ${w.missing}`);
if (!result.ok) {
  const waits = result.reason === REVISE_RUN_REFUSALS.waitingForOwner;
  console.log(`Refused: ${result.reason}: ${result.detail} (${usage})`);
  summary([`### Product owner revision: ${waits ? "waiting for the owner" : "refused"}`, "", `\`${result.reason}\`: ${result.detail}`, "",
    ...holds, `Usage: ${usage}`].join("\n"));
  process.exit(waits ? 0 : 1);
}
const p = result.patch;
const said = result.settled.map((s) => `- ${s.job}, ${s.how === "owner" ? "left to the owner" : s.how}: ${s.reason}`);
console.log(p.jobs.length === 0 ? `No criteria change in ${p.repository} ${p.prd} (${usage}).` : `Revised the criteria of ${p.jobs.join(", ")} in ${p.repository} ${p.prd} (${usage}).`);
for (const s of said) console.log(s);
summary([`### Product owner revision: ${p.jobs.join(", ") || "no criteria change"} in ${p.repository}`, "", `PRD: \`${p.prd}\``, "", ...(said.length > 0 ? ["How its last revision settles each challenge (J-236):", "", ...said, ""] : []), ...holds, `Usage: ${usage}`].join("\n"));
if (p.jobs.length > 0) appendFileSync(need("GITHUB_OUTPUT"), `revision=${encodeRevisionPatch(p)}\n`);
if (result.settled.length > 0) appendFileSync(need("GITHUB_OUTPUT"), `settlement=${encodeSettlement({ repository: p.repository, outcome: p.outcome, settled: result.settled })}\n`);
