// node src/gate/job-apply-cli.ts
// The gate jobs of .github/workflows/build-job.yml (J-106 slice; ADR-0022, ADR-0023). Run in factory-gate with the
// gate's AWS credentials, which can read the gate app's key and nothing else. Reads the patch an agent job handed over
// (PATCH), checks it again against the product's main, applies it as one pull request, and merges it: a tests patch
// at once, an implementation patch once its checks, including `test`, have passed. Once it merges an implementation,
// it records the job's evidence in the product's records (src/gate/job-evidence.ts), verifying the merge again from
// GitHub; if that fails, the merge stands and the job fails, and the owner can record it later with
// src/gate/records-cli.ts evidence.
// J-251: the code is opened first (FIRST=yes) and left there: to merge once its own tests ran again and again, or, when only other
// jobs' tests refused it, until those ran again on main. Then this runs once more (RESUME), with what those runs said, and decides.
// The key is read into memory from Secrets Manager and never printed or written.
import { earlyPassCheck, recordEarlyPass, type EarlyPass } from "./early-pass.ts";
import { productRecords } from "./product-records.ts";
import { recordDelivery } from "../store/deliveries.ts";
import { spawnSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { decodeReads, decodeJobPatch, jobBranch } from "../build-job/job-patch.ts";
import { createHash } from "node:crypto";
import { jobWriter, JOB_WRITER_REFUSALS, REQUIRED_CHECK } from "./job-writer.ts";
import { applyAndMerge, type ApplyResult } from "./product-apply.ts";
import { jobEvidence } from "./job-evidence.ts";
import { recordLearned } from "./learned-records.ts";
import { recordWorkLine } from "./agent-work-records.ts";
import { attemptRecords, attemptFactFromGitHub, closePull, closeRefusedPull } from "./attempt-records.ts";
import { testsHash, type AttemptFact } from "./attempt-fact.ts";
import { heldTests, recordClash } from "../store/held-tests.ts";
import { readRunArtifact } from "../reviewer/screenshots.ts";
import { MAIN_TIMES, encode, OWN_TIMES, readNames, readRepeats } from "../measure/repeat.ts";
import { atRandomOnMain, inWords, othersTests, ownAtRandom } from "./random-failure.ts";
import { recordRandomFailure } from "../store/random-failures.ts";
import { COUNTED_REFUSALS } from "../store/attempts.ts";
import { GATE_SECRET_ID } from "../../infra/stacks/factory-gate.ts";
import { PROOF_RED, proofPasses, proofPoster } from "./proof-post.ts";
import { productVerdict } from "../proof/product-verdict.ts";

const env = process.env;
const need = (name: string) => {
  const v = env[name];
  if (v === undefined || v.trim() === "") throw new Error(`${name} is not set`);
  return v.trim();
};
const patch = decodeJobPatch(need("PATCH"));
const appId = Number(need("GATE_APP_ID"));
if (!Number.isInteger(appId) || appId <= 0) throw new Error("GATE_APP_ID is not an app ID");

const r = spawnSync("aws", ["secretsmanager", "get-secret-value", "--secret-id", GATE_SECRET_ID, "--region", need("AWS_REGION"),
  "--query", "SecretString", "--output", "text"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
if (r.status !== 0) throw new Error(`reading ${GATE_SECRET_ID} failed: ${(r.stderr || "").trim().split("\n")[0]}`);
const privateKey = r.stdout;

const app = { fetch: globalThis.fetch as any, appId, privateKey, factoryRepository: need("GITHUB_REPOSITORY"), now: () => new Date() };
/** The job's accepted tests, while they wait for its code. */
const held = patch.stage !== "implementation" ? undefined : await (async () => {
  const records = productRecords(app);
  return (await heldTests(await records.store(await records.open(patch.repository)))).get(patch.job);
})();
const first = env["FIRST"] === "yes", token = env["GITHUB_TOKEN"]?.trim();
/** The pull request that was left open, and the tests that refused it, if any. */
const resume = env["RESUME"]?.trim() ? { pr: env["RESUME"].trim(), refusedBy: env["SUSPECTS"]?.trim() ? readNames(env["SUSPECTS"].trim()) : [], commit: env["SUSPECTS_AT"]?.trim() ?? "" } : undefined;
// J-122 (ADR-0039): before it merges code, the gate checks that the job's tests failed where they were added. The
// reports are read with the workflow's own token, as for evidence; the last detection is kept to record it.
let earlyPass: Extract<EarlyPass, { status: "detected" }> | undefined;
const writer = jobWriter({
  ...app,
  earlyPass: async (job, call) => {
    const ep = await earlyPassCheck({
      call, job, ...(held === undefined ? {} : { heldAt: held.commit }),
      readReports: async (runLink, artifact) => {
        const a = await readRunArtifact({ fetch: globalThis.fetch as any, runLink, artifact, names: ["unit.txt", "playwright.json"], ...(token ? { token } : {}) });
        return a.ok ? a : { ok: false, detail: `${a.reason}: ${a.detail}`.slice(0, 300) };
      },
    });
    if (ep.status === "detected") earlyPass = ep;
    return ep;
  },
  // Tests that are on main already are locked, so they cannot be written again: their code merges at once.
  mergesLater: first && held !== undefined,
  // J-219 (ADR-0054): the job's tests and code reach main in one merge, tested on what main then holds.
  whole: { updated: (prUrl) => opened!(prUrl) },
  // J-240: tests that cannot pass the type check are not accepted.
  readTypecheck: async (runLink) => {
    const a = await readRunArtifact({ fetch: globalThis.fetch as any, runLink, artifact: "typecheck-report", names: ["typecheck.txt"], ...(token ? { token } : {}) });
    if (!a.ok) console.log(`The type check's report could not be read, so the tests are not held to it: ${a.detail}`);
    return a.ok ? { ok: true, text: a.files["typecheck.txt"] ?? "" } : { ok: false, detail: a.detail };
  },
});
// J-153: a job's code merges only with a green `proof` on its pull request, posted here as soon as it is open; the
// writer then waits for every check, this one with them. The verdict leaves out the criteria the job pursues
// (allowRed): the pull request's own tests prove those.
const opened = patch.stage !== "implementation" ? undefined : async (prUrl: string) => {
  // The pull request's head is its branch's tip: the gate names the branch from the patch, and never reads the pull
  // request itself (J-101).
  const branch = jobBranch(patch, (x) => createHash("sha256").update(x, "utf8").digest("hex"));
  const res = await fetch(`https://api.github.com/repos/${patch.repository}/commits/${encodeURIComponent(branch)}`, {
    headers: { accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", "user-agent": "factory-gate", ...(token ? { authorization: `Bearer ${token}` } : {}) },
  });
  if (!res.ok) throw new Error(`GitHub refused reading ${branch}'s tip for ${prUrl} (${res.status})`);
  const sha = String(((await res.json()) as { sha?: unknown }).sha ?? "");
  const verdict = await productVerdict(patch.repository, token, { allowRedForJob: patch.job });
  const posted = await proofPoster(app).post(patch.repository, sha, verdict, verdict.findings);
  if (posted.status === "refused") throw new Error(posted.detail);
  const red = [...verdict.summary, ...verdict.findings];
  console.log(`proof: ${proofPasses(verdict, verdict.findings) ? "green" : `${red.length} item(s) not green`} on ${prUrl} (allowRed: ${patch.job}'s criteria)`);
  for (const s of red) console.log(`- ${s}`);
  // A red tree outside the job's own criteria is not the agent's fault: not counted, and its pull request stays open.
  if (!proofPasses(verdict, verdict.findings)) return { refused: PROOF_RED, detail: `the product's tree is not green outside ${patch.job}'s criteria: ${red.slice(0, 5).join("; ")}` };
};
const what = `${patch.job} ${patch.stage}`;
const say = (line: string) => { console.log(line); if (env["GITHUB_STEP_SUMMARY"]) appendFileSync(env["GITHUB_STEP_SUMMARY"], `### Gate: ${patch.repository}\n\n${line}\n`); };
/** What the runs in between said, and what follows from it before anything is tried again. */
async function decided(r: NonNullable<typeof resume>): Promise<ApplyResult | undefined> {
  const mine = held === undefined ? [] : ownAtRandom(patch.job, readRepeats(env["OWN_TESTS"]));
  if (mine.length > 0) return { status: "refused", reason: JOB_WRITER_REFUSALS.ownTestsRandom, pr: r.pr, detail: `on the same code, ${mine.map(inWords).join("; ")}` };
  if (held !== undefined && readRepeats(env["OWN_TESTS"]) === undefined) say(`${patch.job}'s own tests did not run again: nothing says that they fail at random.`);
  if (r.refusedBy.length === 0) return undefined;
  const seen = atRandomOnMain(r.refusedBy, readRepeats(env["MAIN_TESTS"]));
  if (seen === undefined) return { status: "refused", reason: JOB_WRITER_REFUSALS.checkFailed, pr: r.pr, detail: `check ${REQUIRED_CHECK} ended failure: tests of other jobs fail with this code, and were not seen to fail at random on main` };
  const records = productRecords(app);
  await records.append(await records.open(patch.repository), `${patch.job}: refused by a test that fails at random`, async (store) => {
    for (const f of seen) await recordRandomFailure(store, { ...f, commit: r.commit, job: patch.job, pr: r.pr, runLink: `https://github.com/${need("GITHUB_REPOSITORY")}/actions/runs/${need("GITHUB_RUN_ID")}`, at: new Date().toISOString() });
  });
  say(`Not ${patch.job}'s fault: on main at ${r.commit}, ${seen.map(inWords).join("; ")}. The checks run again, and this is not one of its tries.`);
  await writer.again(patch);
  return undefined;
}
const result = (resume === undefined ? undefined : await decided(resume)) ?? await applyAndMerge({
  writer: resume === undefined ? writer : { apply: async () => resume.pr, merge: writer.merge }, patch, attempts: 80, pollMs: 15_000, // 20 minutes: a product's checks took 14.5 (run 51133516170)
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  ...(opened ? { opened } : {}),
});
const later = (o: Record<string, string>) => { if (env["GITHUB_OUTPUT"]) appendFileSync(env["GITHUB_OUTPUT"], Object.entries(o).map(([k, v]) => `${k}=${v}\n`).join("")); process.exit(0); };
if (first && result.status === "refused" && result.reason === JOB_WRITER_REFUSALS.mergesLater) {
  say(`Every check passed on ${what}: ${result.pr}. It merges once its own tests ran ${OWN_TIMES} times.`);
  later({ resume: result.pr! });
}
// What the attempt learned, from its pull request's own checks (J-117, ADR-0035): the next attempt is shown it.
// The reports are read with the workflow's own token, as for evidence; a fact that cannot be gathered is left out.
let fact: AttemptFact | undefined;
if (result.status === "refused" && result.pr && patch.stage === "implementation" && result.reason !== undefined && COUNTED_REFUSALS.includes(result.reason)) {
  const NAMES = { "test-report": ["unit.txt", "playwright.json"], "typecheck-report": ["typecheck.txt"] } as const;
  try {
    fact = await attemptFactFromGitHub(app, {
      repository: patch.repository, pr: result.pr, patch, ...(held === undefined ? {} : { testsAt: held.commit }),
      readReports: async (runLink, artifact) => {
        const a = await readRunArtifact({ fetch: globalThis.fetch as any, runLink, artifact, names: NAMES[artifact], ...(token ? { token } : {}) });
        return a.ok ? a : { ok: false, detail: `${a.reason}: ${a.detail}`.slice(0, 1000) };
      },
    });
  } catch (e) {
    console.log(`The refused attempt's fact was not gathered: ${(e as Error).message}.`);
  }
}
const suspects = first && result.status === "refused" && result.reason === JOB_WRITER_REFUSALS.checkFailed ? othersTests(fact, patch.job) : [];
if (suspects.length > 0 && result.status === "refused") {
  const res = await fetch(`https://api.github.com/repos/${patch.repository}/git/ref/heads/main`, { headers: { accept: "application/vnd.github+json", "user-agent": "factory-gate", ...(token ? { authorization: `Bearer ${token}` } : {}) } });
  const commit = res.ok ? String(((await res.json()) as { object?: { sha?: unknown } }).object?.sha ?? "") : "";
  if (/^[0-9a-f]{40}$/.test(commit)) {
    say(`Only other jobs' tests refused ${what}: ${suspects.map((t) => `${t.file}${t.title === "" ? "" : `: "${t.title}"`}`).join("; ")} (${result.pr}). They run ${MAIN_TIMES} times on main without it.`);
    later({ resume: result.pr!, suspects: encode(suspects), commit });
  }
}
const line = result.status === "merged" && patch.stage === "tests" ? `Accepted ${what}: ${result.pr} at ${result.sha}. They reach main with the job's code.`
  : result.status === "merged" ? `Merged ${what}: ${result.pr} as ${result.sha}.`
  : result.status === "pending" ? `Opened ${what}: ${result.pr}; not merged: ${result.detail}.`
  : `Refused ${what}${result.reason ? ` (${result.reason})` : ""}: ${result.detail}${result.pr ? ` (${result.pr})` : ""}`;
say(line);
if (result.status !== "merged") {
  // A refusal of the agent's own work counts toward the job's escalation (J-115, J-184): once its re-queues are
  // used, the frontier stops picking it until the owner sends it back.
  if (result.status === "refused" && (patch.stage === "implementation" || result.reason === JOB_WRITER_REFUSALS.checkFailed) && result.reason !== undefined && COUNTED_REFUSALS.includes(result.reason)) {
    const rec = await attemptRecords(app).refused({
      repository: patch.repository, job: patch.job, reason: result.reason, detail: result.detail.replace(/[\u0000-\u001f\u007f]+/g, " ").slice(0, 1000),
      ...(result.pr ? { pr: result.pr } : {}), ...(fact !== undefined ? { fact } : {}), ...(patch.stage === "tests" ? { stage: "tests" } : {}),
    });
    const said = rec.ok ? `Recorded the refused attempt at ${patch.job}${rec.commit ? ` (records commit ${rec.commit})` : ""}.` : `Did not record the refused attempt (${rec.reason}): ${rec.detail}`;
    console.log(said);
    if (env["GITHUB_STEP_SUMMARY"]) appendFileSync(env["GITHUB_STEP_SUMMARY"], `\n${said}\n`);
    // J-119: the refused pull request is closed once its refusal is recorded; a failure to close is only logged.
    if (rec.ok && result.pr) {
      let closed: string;
      try {
        const c = await closeRefusedPull(app, { repository: patch.repository, pr: result.pr, reason: result.reason, detail: result.detail });
        closed = c.ok ? `Closed the refused pull request ${result.pr}.` : `Left the refused pull request open (${c.reason}): ${c.detail}`;
      } catch (e) {
        closed = `Could not close the refused pull request ${result.pr}: ${(e as Error).message}.`;
      }
      console.log(closed);
    }
  }
  if (result.status === "refused" && result.reason === JOB_WRITER_REFUSALS.ownTestsRandom) {
    // The code is not judged by tests that say two things of it. The refusal is of the tests: they are held no more (held-tests.ts),
    // and whoever writes them again is told why.
    const detail = `${result.detail}. Write tests that say the same each time`.replace(/[\u0000-\u001f\u007f]+/g, " ").slice(0, 1000);
    const rec = await attemptRecords(app).refused({ repository: patch.repository, job: patch.job, reason: JOB_WRITER_REFUSALS.checkFailed, detail, ...(result.pr ? { pr: result.pr } : {}), stage: "tests" });
    say(rec.ok ? `${patch.job}'s tests are written again.` : `Did not record that ${patch.job}'s tests fail at random (${rec.reason}): ${rec.detail}`);
    for (const pr of rec.ok ? [result.pr, held?.pr] : []) {
      if (pr === undefined) continue;
      const c = await closePull(app, { repository: patch.repository, pr, body: `Not merged: ${detail}. ${patch.job}'s tests are written again.` });
      console.log(c.ok ? `Closed ${pr}.` : `Left ${pr} open: ${c.detail}`);
    }
  }
  if (result.status === "refused" && result.reason === JOB_WRITER_REFUSALS.clash) {
    // It is built again on the main that moved. Recorded, so that how often it happens can be seen (ADR-0054).
    const records = productRecords(app);
    await records.append(await records.open(patch.repository), `${patch.job}: built again, main moved`, (store) =>
      recordClash(store, { job: patch.job, detail: result.detail, ...(result.pr ? { pr: result.pr } : {}), at: new Date() }));
    if (result.pr) {
      const c = await closePull(app, { repository: patch.repository, pr: result.pr, body: `Not merged: ${result.detail}. The job is built again on the new main, and this is not one of its tries (ADR-0054).` });
      console.log(c.ok ? `Closed ${result.pr}.` : `Left ${result.pr} open: ${c.detail}`);
    }
  }
  if (result.status === "refused" && result.reason === JOB_WRITER_REFUSALS.testsPassBeforeCode && earlyPass) {
    // The challenge keeps the job unproven and off the frontier until the owner decides; then the pull request is closed.
    const ep = earlyPass;
    const records = productRecords(app);
    try {
      const ctx = await records.open(patch.repository);
      const done = await records.append(ctx, `${patch.job}: its tests passed before its code`, (store) =>
        recordEarlyPass(store, { job: patch.job, commit: ep.commit, runLink: ep.runLink, files: ep.files, ...(result.pr ? { pr: result.pr } : {}), at: new Date() }));
      console.log(`Opened the challenge "tests pass before code" on ${patch.job} (${done.result})${done.commit ? `, records commit ${done.commit}` : ""}.`);
    } catch (e) {
      console.log(`Did not record the challenge on ${patch.job}: ${(e as Error).message}.`);
    }
    if (result.pr) {
      try {
        const c = await closeRefusedPull(app, { repository: patch.repository, pr: result.pr, reason: result.reason ?? JOB_WRITER_REFUSALS.testsPassBeforeCode, detail: result.detail });
        console.log(c.ok ? `Closed ${result.pr}.` : `Left ${result.pr} open (${c.reason}): ${c.detail}`);
      } catch (e) {
        console.log(`Could not close ${result.pr}: ${(e as Error).message}.`);
      }
    }
  }
  process.exit(1);
}

// The agent's version (ADR-0029, J-107), computed by the gate from the role and the pinned model.
// The paths the builder read (J-113, ADR-0031 point 7), from the agent job's output. A bad list is reported, never
// fatal: the pull request is already merged, and its evidence is still to be recorded.
let reads: string[] = [];
try {
  reads = decodeReads(env["READS"] ?? "");
} catch (e) {
  console.log(`The paths read are not recorded: ${(e as Error).message}.`);
}
const work = await recordWorkLine(app, env["AGENT_MODEL"], {
  repository: patch.repository, role: patch.stage === "tests" ? "test-writer" : "implementer", jobs: [patch.job],
  what: `${patch.stage === "tests" ? "tests" : "code"} pull request ${result.pr}`, ...(reads.length > 0 ? { reads } : {}),
});
console.log(work);
if (env["GITHUB_STEP_SUMMARY"]) appendFileSync(env["GITHUB_STEP_SUMMARY"], `\n${work}\n`);

// J-147 (ADR-0047 point 3): a merged tests pull request is a delivery of the job, not its final one.
if (patch.stage === "tests") {
  try {
    const records = productRecords(app);
    const ctx = await records.open(patch.repository);
    const done = await records.append(ctx, `${patch.job}: tests delivered`, (store) => recordDelivery(store, { stage: "tests", job: patch.job, pr: result.pr, mergedAt: new Date(), held: { commit: result.sha, sha256: testsHash(patch.files) } }));
    console.log(`Recorded ${patch.job}'s tests delivery${done.commit ? ` (records commit ${done.commit})` : ""}.`);
  } catch (e) {
    // Nothing but this record says the tests were accepted.
    throw new Error(`${patch.job}'s tests were not recorded as accepted: ${(e as Error).message}`);
  }
}

if (patch.stage === "implementation") {
  const pr = /\/pull\/([0-9]+)$/.exec(result.pr)?.[1] ?? "";
  const ev = await jobEvidence(app).record({ repository: patch.repository, pr, job: patch.job });
  const said = ev.ok
    ? `Recorded ${patch.job}'s evidence: ${ev.recorded.length} record(s) at ${ev.head}${ev.commit ? ` (records commit ${ev.commit})` : ""}.`
    : `Merged, but did not record ${patch.job}'s evidence (${ev.reason}): ${ev.detail}. Record it with the records workflow's evidence action, pull request ${pr}.`;
  console.log(said);
  if (env["GITHUB_STEP_SUMMARY"]) appendFileSync(env["GITHUB_STEP_SUMMARY"], `\n${said}\n`);
  // J-257: what a later job on the same files needs. The job is merged and proven without it, so a failure is only said.
  try {
    const l = await recordLearned(app, { patch, reads, commit: result.sha });
    if (l.facts + l.uses > 0) say(`Recorded what ${patch.job} learned: ${l.facts} fact(s); it relied on ${l.uses} of earlier jobs.`);
  } catch (e) {
    console.log(`What ${patch.job} learned is not recorded: ${(e as Error).message}.`);
  }
  if (held !== undefined) {
    const c = await closePull(app, { repository: patch.repository, pr: held.pr, body: `These tests reached main with the job's code, in ${result.pr}.` });
    if (!c.ok) console.log(`Left ${held.pr} open: ${c.detail}`);
  }
  if (!ev.ok) process.exit(1);
}
