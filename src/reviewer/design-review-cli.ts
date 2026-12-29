// node src/reviewer/design-review-cli.ts outcomes/<name>.md
// J-109 (ADR-0026): the design reviewer's job, in factory-agents. Reads the product's graph, PRD and records with no
// credential beyond RECORDS_READ_TOKEN, and each proving run's ui-screenshots artifact with ARTIFACT_READ_TOKEN (the
// workflow's own token: the product is public). Every archive is read before any model call; the reviewer then views
// the screenshots it chooses (J-121). Hands its reviews to
// the gate's job as the step output "design"; writes nothing anywhere.
import { endedBy, githubLedger, outcomeProduct } from "../run/run-ledger.ts";
import { appendFileSync, readFileSync } from "node:fs";
import { capsFromEnv } from "../run/run.ts";
import { requireBudget } from "../run/budget-check.ts";
import { bedrockCliModel } from "../run/bedrock-cli.ts";
import { githubFileReader } from "./review-run.ts";
import { githubApiCall, readRecords } from "../store/github-records.ts";
import { DESIGN_RUN_REFUSALS, designReviewForOutcome } from "./design-review-run.ts";
import { downloadScreenshotArchive } from "./screenshots.ts";
import { encodeDesignPatch } from "./design-patch.ts";

const env = process.env;
const need = (name: string) => {
  const v = env[name];
  if (v === undefined || v.trim() === "") throw new Error(`${name} is not set`);
  return v.trim();
};
const outcomeFile = process.argv[2] ?? "";
const now = () => new Date();
const token = env["ARTIFACT_READ_TOKEN"]?.trim();
// J-124: every call this run makes is counted, and the run record handed to the gate's ledger step.
const ledgerCaps = capsFromEnv(env, now());
const month = await requireBudget({ env, product: outcomeProduct(outcomeFile), now: now() });
const ledger = githubLedger({ env, role: "design-reviewer", month, modelId: need("FACTORY_MODEL_ID"), model: bedrockCliModel({ modelId: need("FACTORY_MODEL_ID"), region: need("AWS_REGION"), maxTokens: 4000 }), caps: ledgerCaps, now, ...((outcomeProduct(outcomeFile)) ? { repository: (outcomeProduct(outcomeFile))! } : {}) });
const result = await designReviewForOutcome({
  outcomeFile,
  readOutcome: (f) => readFileSync(new URL(`../../${f}`, import.meta.url), "utf8"),
  factoryRepository: need("GITHUB_REPOSITORY"),
  readFile: githubFileReader(globalThis.fetch as any, env["RECORDS_READ_TOKEN"]),
  readRecords: async (repository) => {
    const snap = await readRecords(githubApiCall(globalThis.fetch as any, repository, env["RECORDS_READ_TOKEN"]));
    return (f) => snap.texts.get(f);
  },
  readArchive: (runLink) => downloadScreenshotArchive({ fetch: globalThis.fetch as any, runLink, ...(token ? { token } : {}) }),
  // The tools are offered turn by turn (J-121): view_screenshots, then record_findings.
  model: ledger.model,
  caps: ledgerCaps,
  now,
});

ledger.cameTo(result);
ledger.finish(endedBy(result));
const usage = `${result.usage.calls} call(s), ${result.usage.tokens} tokens, $${result.usage.costUsd.toFixed(4)}`;
const summary = (text: string) => { if (env["GITHUB_STEP_SUMMARY"]) appendFileSync(env["GITHUB_STEP_SUMMARY"], text + "\n"); };
const cell = (s: string) => s.replace(/\|/g, "\\|");
const skipped = result.skipped.length > 0 ? [`Skipped: ${result.skipped.map((s) => `${s.job} (${s.reason})`).join(", ")}`, ""] : [];
if (!result.ok) {
  console.log(`Refused: ${result.reason}: ${result.detail} (${usage})`);
  summary([`### Design reviewer: ${result.reason === DESIGN_RUN_REFUSALS.nothingToReview ? "nothing to review" : "refused"}`, "",
    `\`${result.reason}\`: ${result.detail}`, "", ...skipped, `Usage: ${usage}`].join("\n"));
  process.exit(result.reason === DESIGN_RUN_REFUSALS.nothingToReview ? 0 : 1);
}
const findings = result.patch.reviews.flatMap((r) => r.findings.map((f) => ({ job: r.job, ...f })));
console.log(`Reviewed ${result.patch.reviews.map((r) => r.job).join(", ")} in ${result.patch.repository}: ${findings.length} finding(s) (${usage}).`);
for (const f of findings) console.log(`  ${f.job}: ${f.what} (${f.why})`);
summary([`### Design reviewer: ${findings.length} finding(s) on ${result.patch.repository}`, "", `Usage: ${usage}`, "",
  `Read: ${result.patch.reviews.map((r) => `${r.job} ([run](${r.runLink}))`).join(", ")}`, "", ...skipped,
  "| Job | What | Why |", "|---|---|---|", ...findings.map((f) => `| ${f.job} | ${cell(f.what)} | ${cell(f.why)} |`)].join("\n"));
if (env["GITHUB_OUTPUT"]) appendFileSync(env["GITHUB_OUTPUT"], `design=${encodeDesignPatch(result.patch)}\n`);
