// J-115 (ADR-0033; kit E9 interim): the gate records each implementation it refuses for the agent's own work in the
// product's records, through src/gate/product-records.ts like every records write: only with a token limited to the
// product, as one compare-and-swap commit. Enough of them in a row escalate it (ADR-0050,
// src/store/attempts.ts). Tests: tests/J-115/attempt-records-gate.test.ts.
import type { GateAppOptions } from "./product-writer.ts";
import { productRecords, RecordsRefusal } from "./product-records.ts";
import { COUNTED_REFUSALS, recordRefusedAttempt } from "../store/attempts.ts";
import { attemptFact, type AttemptFact, type ReportRead } from "./attempt-fact.ts";
import { gateAppClient, readPullMetadata } from "./product-writer.ts";
import { PRODUCT_CHECK_TYPES } from "../build-job/product-jobs.ts";
import type { JobPatch } from "../build-job/job-patch.ts";
import type { ReadReports } from "./job-evidence.ts";

export const ATTEMPT_RECORD_REFUSALS = { badRequest: "bad_request" } as const;
type Refused = { ok: false; reason: string; detail: string };
const refused = (reason: string, detail: string): Refused => ({ ok: false, reason, detail });
const JOB_ID = /^J-[0-9]{1,6}$/;
const MAX_DETAIL = 1000;

export function attemptRecords(o: GateAppOptions) {
  const records = productRecords(o);

  async function refusedAttempt(d: { repository: string; job: string; reason: string; detail: string; pr?: string; fact?: AttemptFact; stage?: "tests" }): Promise<{ ok: true; commit?: string } | Refused> {
    if (!JOB_ID.test(d.job)) return refused(ATTEMPT_RECORD_REFUSALS.badRequest, `${JSON.stringify(d.job)} is not a job ID`);
    if (!COUNTED_REFUSALS.includes(d.reason)) return refused(ATTEMPT_RECORD_REFUSALS.badRequest, `${d.reason} is not a refusal of the agent's work`);
    if (d.detail.length > MAX_DETAIL || /[\u0000-\u001f\u007f]/.test(d.detail)) {
      return refused(ATTEMPT_RECORD_REFUSALS.badRequest, `a detail is one line of at most ${MAX_DETAIL} characters`);
    }
    try {
      const ctx = await records.open(d.repository);
      const appended = await records.append(ctx, `refused attempt at ${d.job}`, async (store) => {
        try {
          await recordRefusedAttempt(store, { job: d.job, reason: d.reason, detail: d.detail, ...(d.pr !== undefined ? { pr: d.pr } : {}), at: o.now(), ...(d.fact !== undefined ? { fact: d.fact } : {}), ...(d.stage !== undefined ? { stage: d.stage } : {}) });
        } catch (e) {
          // Thrown, not returned: nothing is committed.
          throw new RecordsRefusal(ATTEMPT_RECORD_REFUSALS.badRequest, (e as Error).message);
        }
        return { ok: true as const };
      });
      return { ok: true, ...(appended.commit ? { commit: appended.commit } : {}) };
    } catch (e) {
      if (e instanceof RecordsRefusal) return refused(e.reason, e.message);
      throw e;
    }
  }

  return { refused: refusedAttempt };
}

const PASSED = new Set(["success", "neutral", "skipped"]);
const REPORT = { integration: "test-report", type_check: "typecheck-report" } as const;

/**
 * J-117 (ADR-0035 point 1): the fact a refused implementation leaves, from the refused pull request's own checks.
 * Reads the pull request's head, that commit's product checks, the report of each one that did not pass, and each
 * changed file at the patch's base. Writes nothing.
 */
export async function attemptFactFromGitHub(o: GateAppOptions, d: { repository: string; pr: string; patch: JobPatch; readReports: ReadReports; /** J-219: where the job's tests are, when they are not at the patch's base. */ testsAt?: string }): Promise<AttemptFact> {
  const number = /\/pull\/([0-9]+)$/.exec(d.pr)?.[1];
  if (number === undefined) throw new Error(`${JSON.stringify(d.pr)} is not a pull request link`);
  const c = await gateAppClient(o).repositoryClient(d.repository);
  const head = (await readPullMetadata(c, number)).head.sha;
  const res = await c.call(`/commits/${head}/check-runs?per_page=100`);
  if (!res.ok) throw new Error(`GitHub refused reading the checks (${res.status})`);
  const runs = ((await res.json()) as { check_runs: { name: string; status: string; conclusion: string | null; html_url?: string; completed_at?: string | null }[] }).check_runs;
  const reports: { test?: ReportRead; typecheck?: ReportRead } = {};
  for (const [name, type] of Object.entries(PRODUCT_CHECK_TYPES)) {
    const done = runs.filter((r) => r.name === name && r.status === "completed" && typeof r.html_url === "string")
      .sort((a, b) => Date.parse(b.completed_at ?? "") - Date.parse(a.completed_at ?? ""))[0];
    if (done === undefined || PASSED.has(done.conclusion ?? "")) continue;
    const artifact = REPORT[type as keyof typeof REPORT];
    if (artifact === undefined) continue;
    reports[artifact === "test-report" ? "test" : "typecheck"] = await d.readReports(done.html_url!, artifact);
  }
  const files: { path: string; before?: string; after: string }[] = [];
  for (const f of d.patch.files) {
    const before = await c.read(f.path, d.patch.baseSha);
    files.push({ path: f.path, after: f.content, ...(before !== undefined ? { before: before.text } : {}) });
  }
  // The job's own tests at the base (ADR-0036): a later brief hides this fact once they change.
  const tests: { path: string; content: string }[] = [];
  const at = d.testsAt ?? d.patch.baseSha;
  const list = async (dir: string): Promise<void> => {
    const r = await c.call(`${c.contentsPath(dir)}?ref=${encodeURIComponent(at)}`);
    if (r.status === 404) return;
    if (!r.ok) throw new Error(`GitHub refused listing ${dir} (${r.status})`);
    const entries = (await r.json()) as { path: string; type: string }[];
    for (const e of Array.isArray(entries) ? entries : []) {
      if (e.type === "dir") await list(e.path);
      else if (e.type === "file") {
        const f = await c.read(e.path, at);
        if (f !== undefined) tests.push({ path: e.path, content: f.text });
      }
    }
  };
  await list(`tests/${d.patch.job}`);
  return attemptFact({ base: d.patch.baseSha, files, ...reports, tests, ...(d.patch.strategy !== undefined ? { strategy: d.patch.strategy } : {}) });
}

/**
 * J-119: closes the pull request of an implementation the gate refused, after the refusal is recorded. Only an open,
 * unmerged pull request the gate's own app opened on a factory/ branch of this product; anything else is left alone.
 * It comments once with the refusal, then closes it. The branch is kept.
 */
export async function closeRefusedPull(o: GateAppOptions, d: { repository: string; pr: string; reason: string; detail: string }): Promise<{ ok: true } | Refused> {
  return closePull(o, { ...d, body: `Refused (${d.reason}): ${d.detail.replace(/[\u0000-\u001f\u007f]+/g, " ").slice(0, 1000)}. The refusal and what the attempt learned are in the product's records; the job's next attempt is shown them.` });
}

/** Closes an open pull request of the gate's own, with one comment. J-219: also that of accepted tests, once they are on main with their code. */
export async function closePull(o: GateAppOptions, d: { repository: string; pr: string; body: string }): Promise<{ ok: true } | Refused> {
  const notClosed = (detail: string) => refused("not_closed", detail);
  const m = /^https:\/\/github\.com\/([A-Za-z0-9-]+\/[A-Za-z0-9._-]+)\/pull\/([0-9]{1,9})$/.exec(d.pr);
  if (m === null || m[1]!.toLowerCase() !== d.repository.toLowerCase()) return notClosed(`${JSON.stringify(d.pr)} is not a pull request of ${d.repository}`);
  const number = m[2]!;
  const app = gateAppClient(o);
  const c = await app.repositoryClient(d.repository);
  const pull = await readPullMetadata(c, number);
  const bot = await app.botLogin();
  if (pull.state !== "open" || pull.merged === true) return notClosed(`pull request ${number} is not open`);
  if (pull.user.login !== bot) return notClosed(`pull request ${number} was not opened by the gate (${bot})`);
  if (!pull.head.ref.startsWith("factory/")) return notClosed(`pull request ${number} is not on a factory/ branch`);
  const comment = await c.call(`/issues/${number}/comments`, { method: "POST", body: { body: d.body } });
  if (!comment.ok) throw new Error(`GitHub refused the comment (${comment.status})`);
  const close = await c.call(`/pulls/${number}`, { method: "PATCH", body: { state: "closed" } });
  if (!close.ok) throw new Error(`GitHub refused closing the pull request (${close.status})`);
  return { ok: true };
}
