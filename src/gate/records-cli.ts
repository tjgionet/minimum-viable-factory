// node src/gate/records-cli.ts <evidence|review|settle|dismiss|send-back|typecheck>
// The gate's writes to a product's records (ADR-0022, ADR-0023; src/gate/product-records.ts). Runs in factory-gate
// with the gate's AWS credentials, which can read the gate app's key and nothing else.
//   evidence: records evidence for a job whose implementation pull request the gate already merged, after verifying
//             it all again from GitHub (src/gate/job-evidence.ts). PRODUCT, PR (its number), JOB.
//   review:   records the reviewer's challenges, handed over by the review job as REVIEW (src/gate/challenge-records.ts).
//   settle:   records how the product owner's last revision settled its jobs' challenges (J-236), handed over as SETTLEMENT.
//   dismiss:  dismisses one open challenge, for the owner only, with a reason. PRODUCT, CHALLENGE, REASON; the one
//             dismissing is GITHUB_ACTOR, the user who started the workflow.
//   send-back: sends one job whose challenges wait for the owner back for one more round (ADR-0025), for the owner
//             only, with a reason. PRODUCT, JOB, REASON; the one sending it back is GITHUB_ACTOR.
//   typecheck: records main's passing typecheck as type_check evidence for one job the gate already recorded
//             (ADR-0027, J-108 backfill; src/gate/job-evidence.ts recordMainTypecheck). PRODUCT, JOB.
// The key is read into memory from Secrets Manager and never printed or written.
import { spawnSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { GATE_SECRET_ID } from "../../infra/stacks/factory-gate.ts";
import { jobEvidence } from "./job-evidence.ts";
import { challengeRecords } from "./challenge-records.ts";
import { recordWorkLine } from "./agent-work-records.ts";
import { decodeSettlement } from "../product-owner/settle.ts";
import { decodeReviewPatch } from "../reviewer/review-patch.ts";

const env = process.env;
const need = (name: string) => {
  const v = env[name];
  if (v === undefined || v.trim() === "") throw new Error(`${name} is not set`);
  return v.trim();
};
const action = process.argv[2];
if (action !== "evidence" && action !== "review" && action !== "settle" && action !== "dismiss" && action !== "send-back" && action !== "advise" && action !== "typecheck") {
  throw new Error("the action is evidence, review, settle, dismiss, send-back or typecheck");
}
const review = action === "review" ? decodeReviewPatch(need("REVIEW")) : undefined;
const settlement = action === "settle" ? decodeSettlement(need("SETTLEMENT")) : undefined;
const appId = Number(need("GATE_APP_ID"));
if (!Number.isInteger(appId) || appId <= 0) throw new Error("GATE_APP_ID is not an app ID");

const r = spawnSync("aws", ["secretsmanager", "get-secret-value", "--secret-id", GATE_SECRET_ID, "--region", need("AWS_REGION"),
  "--query", "SecretString", "--output", "text"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
if (r.status !== 0) throw new Error(`reading ${GATE_SECRET_ID} failed: ${(r.stderr || "").trim().split("\n")[0]}`);
const app = { fetch: globalThis.fetch as any, appId, privateKey: r.stdout, factoryRepository: need("GITHUB_REPOSITORY"), now: () => new Date() };

let line: string;
let ok: boolean;
if (action === "evidence") {
  const product = need("PRODUCT");
  const result = await jobEvidence(app).record({ repository: product, pr: need("PR"), job: need("JOB") });
  ok = result.ok;
  line = result.ok
    ? `Recorded ${result.job}'s evidence from ${product}#${env["PR"]?.trim()}: ${result.recorded.length} record(s) at ${result.head}${result.commit ? `, records commit ${result.commit}` : " (already recorded)"}.`
    : `Refused (${result.reason}): ${result.detail}`;
} else if (action === "typecheck") {
  // Backfill (ADR-0027, J-108): main's passing typecheck, recorded as type_check evidence for one job already proven.
  const product = need("PRODUCT");
  const result = await jobEvidence(app).recordMainTypecheck({ repository: product, job: need("JOB") });
  ok = result.ok;
  line = result.ok
    ? `Recorded ${result.job}'s type check from main at ${result.head}: ${result.recorded.length} record(s)${result.commit ? `, records commit ${result.commit}` : " (already recorded)"}.`
    : `Refused (${result.reason}): ${result.detail}`;
} else if (action === "review") {
  const result = await challengeRecords(app).recordChallenges(review!);
  ok = result.ok;
  line = result.ok
    ? `Recorded the review of ${review!.repository}: ${result.opened.length} challenge(s) opened, ${result.resolved.length} resolved${result.commit ? `, records commit ${result.commit}` : ""}.` +
      result.opened.map((id) => `\n- opened ${id}`).join("")
    : `Refused (${result.reason}): ${result.detail}`;
  // The agent's version (ADR-0029, J-107), computed by the gate from the role and the pinned model.
  if (result.ok) line += "\n" + await recordWorkLine(app, env["AGENT_MODEL"], {
    repository: review!.repository, role: "reviewer", jobs: review!.jobs.map((j) => j.id), what: `review of ${review!.outcome} (${review!.prd})`,
  });
} else if (action === "settle") {
  const result = await challengeRecords(app).settleLast(settlement!);
  ok = result.ok;
  line = result.ok ? `Settled ${result.closed.length} challenge(s) in ${settlement!.repository}, and left ${result.forOwner.length} to the owner${result.commit ? `, records commit ${result.commit}` : ""}.` : `Refused (${result.reason}): ${result.detail}`;
} else if (action === "advise") {
  const product = need("PRODUCT");
  const job = need("JOB");
  const result = await challengeRecords(app).advise({ repository: product, job, by: need("GITHUB_ACTOR"), reason: need("REASON") });
  ok = result.ok;
  line = result.ok ? `Recorded the advice on ${job} in ${product}${result.commit ? `, records commit ${result.commit}` : ""}.` : `Refused (${result.reason}): ${result.detail}`;
} else if (action === "send-back") {
  const product = need("PRODUCT");
  const job = need("JOB");
  const result = await challengeRecords(app).sendBack({ repository: product, job, by: need("GITHUB_ACTOR"), reason: need("REASON") });
  ok = result.ok;
  line = result.ok ? `Sent ${job} in ${product} back for one more round${result.commit ? `, records commit ${result.commit}` : ""}.` : `Refused (${result.reason}): ${result.detail}`;
} else {
  const product = need("PRODUCT");
  const challenge = need("CHALLENGE");
  const result = await challengeRecords(app).dismiss({ repository: product, challenge, by: need("GITHUB_ACTOR"), reason: need("REASON") });
  ok = result.ok;
  line = result.ok ? `Dismissed challenge ${challenge} in ${product}${result.commit ? `, records commit ${result.commit}` : ""}.` : `Refused (${result.reason}): ${result.detail}`;
}
console.log(line);
if (env["GITHUB_STEP_SUMMARY"]) appendFileSync(env["GITHUB_STEP_SUMMARY"], `### Gate records: ${action}\n\n${line}\n`);
process.exit(ok ? 0 : 1);
