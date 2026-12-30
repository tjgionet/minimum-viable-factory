// J-103: the gate records the reviewer's challenges in the product's records, and the owner's dismissals (PRD-001;
// ADR-0004 point 3, ADR-0022 point 3, ADR-0023 point 5). The review job is a model job and writes nothing: it hands
// its result on as a review patch (src/reviewer/review-patch.ts), which the gate decodes strictly and checks again:
//   - the product repository is one the gate app is installed on, never this factory (src/gate/product-records.ts);
//   - every reviewed job is in the product's graph.md on main, once, and the criteria the reviewer read are exactly
//     its criteria on main now; if they changed since, the review is stale and is refused (review again);
//   - the challenges pass the reviewer's own strict check (src/reviewer/reviewer.ts checkReview), each naming a
//     reviewed job.
// Then src/reviewer/challenges.ts recordReview decides what opens and what resolves, as one append to the records.
// A dismissal is the owner's alone: src/reviewer/challenges.ts dismissChallenge, with the owner being this factory
// repository's owner and the one dismissing being the GitHub user who started the gate's workflow, and a reason.
// The frontier and the proof query then read the challenges with everything else (src/build-job/product-jobs.ts).
// ADR-0025: the gate refuses a review that read a job src/reviewer/rounds.ts holds: one with tests on the product's
// main, with evidence, or whose rounds are used (waiting for the owner or not), checked against the same records it
// appends to. A send-back, like a dismissal, is the owner's alone, with a reason: src/reviewer/rounds.ts sendBack
// grants one waiting job one more round. Tests: tests/J-103/rounds-gate.test.ts.
// Tests: tests/J-106/challenge-records.test.ts.
import { productRecords, RecordsRefusal, testedJobs } from "./product-records.ts";
import { advise as adviseJob, HOLDS, lastReviewOf, reviewHolds, sendBack as sendJobBack } from "../reviewer/rounds.ts";
import { openFindings, settle, waitingJobs, type FindingAnswer, type LeftOut } from "../reviewer/waiting.ts";
import type { GateAppOptions } from "./product-writer.ts";
import { checkReview, type ReviewedJob } from "../reviewer/reviewer.ts";
import { waitToBeTaken } from "../store/first-versions.ts";
import { dismissChallenge, recordReview, settleChallenges } from "../reviewer/challenges.ts";
import type { ReviewPatch } from "../reviewer/review-patch.ts";
import type { Settlement } from "../product-owner/settle.ts";

/** The reason codes (ADR-0015), besides RECORDS_REFUSALS and src/reviewer/challenges.ts CHALLENGE_REFUSALS. */
export const CHALLENGE_RECORD_REFUSALS = {
  unknownJob: "unknown_job",
  criteriaMoved: "criteria_moved",
  badReview: "bad_review",
  badRequest: "bad_request",
  notWaitingSo: "not_waiting_so",
} as const;

const JOB_ID = /^J-[0-9]{1,6}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MAX_REASON = 1000;

type Refused = { ok: false; reason: string; detail: string };
const refused = (reason: string, detail: string): Refused => ({ ok: false, reason, detail });
const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

export function challengeRecords(o: GateAppOptions) {
  const records = productRecords(o);

  async function recordChallenges(patch: ReviewPatch): Promise<{ ok: true; opened: string[]; resolved: string[]; commit?: string } | Refused> {
    try {
      const ctx = await records.open(patch.repository);
      const jobs: ReviewedJob[] = [];
      for (const r of patch.jobs) {
        const job = ctx.jobs.find((j) => j.id === r.id);
        if (!job) return refused(CHALLENGE_RECORD_REFUSALS.unknownJob, `${r.id} is not in ${patch.repository}'s graph.md`);
        if (jobs.some((j) => j.id === r.id)) return refused(CHALLENGE_RECORD_REFUSALS.badReview, `${r.id} is in the review twice`);
        if (!sameList(r.criteria, job.criteria)) {
          return refused(CHALLENGE_RECORD_REFUSALS.criteriaMoved, `${r.id}'s criteria on ${patch.repository}'s main are not the ones reviewed; review again`);
        }
        jobs.push({ id: job.id, title: job.title, criteria: [...job.criteria] });
      }
      const checked = checkReview(JSON.stringify({ challenges: patch.challenges }), jobs.map((j) => j.id));
      if (!checked.ok) return refused(CHALLENGE_RECORD_REFUSALS.badReview, `${checked.reason}: ${checked.detail}`);

      const tested = await testedJobs(ctx.c, ctx.mainSha, jobs.map((j) => j.id));
      const appended = await records.append(ctx, `review of ${patch.outcome} (${patch.prd}): ${checked.challenges.length} challenge(s)`,
        async (store): Promise<Awaited<ReturnType<typeof recordReview>> | Refused> => {
          const liked = await waitToBeTaken(store, tested, async (path) => await ctx.c.read(path, ctx.mainSha) !== undefined);
          const { held } = await reviewHolds(store, jobs.map((j) => j.id), tested, liked);
          const first = jobs.find((j) => held.has(j.id));
          if (first) return refused(held.get(first.id)!, `${first.id} is not reviewed again: ${held.get(first.id)} (ADR-0025)`);
          return recordReview(store, { jobs, challenges: checked.challenges, last: await lastReviewOf(store, jobs.map((j) => j.id)), always: jobs.some((j) => liked.has(j.id)) }, o.now());
        });
      if (!appended.result.ok) return appended.result;
      return { ok: true, opened: appended.result.opened, resolved: appended.result.resolved, ...(appended.commit ? { commit: appended.commit } : {}) };
    } catch (e) {
      if (e instanceof RecordsRefusal) return refused(e.reason, e.message);
      throw e;
    }
  }

  /** J-236: records how a last revision settled its jobs' challenges, once its criteria are on the product's main. */
  async function settleLast(s: Settlement): Promise<{ ok: true; closed: string[]; forOwner: string[]; commit?: string } | Refused> {
    try {
      const ctx = await records.open(s.repository);
      const jobs = [...new Set(s.settled.map((x) => x.job))];
      const tested = await testedJobs(ctx.c, ctx.mainSha, jobs);
      const appended = await records.append(ctx, `the last revision of ${jobs.join(", ")}: ${s.settled.length} challenge(s) settled`,
        async (store): Promise<Awaited<ReturnType<typeof settleChallenges>> | Refused> => {
          const { held } = await reviewHolds(store, jobs, tested);
          const not = jobs.find((j) => held.get(j) !== HOLDS.lastRevision);
          if (not !== undefined) return refused(CHALLENGE_RECORD_REFUSALS.notWaitingSo, `${not}'s challenges are not its last revision's to settle (ADR-0025)`);
          return settleChallenges(store, s.settled, ctx.jobs, o.now());
        });
      if (!appended.result.ok) return appended.result;
      return { ...appended.result, ...(appended.commit ? { commit: appended.commit } : {}) };
    } catch (e) {
      if (e instanceof RecordsRefusal) return refused(e.reason, e.message);
      throw e;
    }
  }

  /** Dismisses one open challenge. `by` is the GitHub user who started the gate's workflow; only the owner may. */
  async function dismiss(d: { repository: string; challenge: string; by: string; reason: string }): Promise<{ ok: true; commit?: string } | Refused> {
    if (!UUID.test(d.challenge)) return refused(CHALLENGE_RECORD_REFUSALS.badRequest, `${JSON.stringify(d.challenge)} is not a challenge ID`);
    if (d.reason.length > MAX_REASON || /[\u0000-\u0008\u000b-\u001f\u007f]/.test(d.reason)) {
      return refused(CHALLENGE_RECORD_REFUSALS.badRequest, `a reason is plain text of at most ${MAX_REASON} characters`);
    }
    const owner = o.factoryRepository.split("/")[0] ?? "";
    try {
      const ctx = await records.open(d.repository);
      const appended = await records.append(ctx, `dismissal of challenge ${d.challenge} by ${d.by}`,
        (store) => dismissChallenge(store, d.challenge, { by: d.by, reason: d.reason, at: o.now() }, { owner }));
      if (!appended.result.ok) return appended.result;
      return { ok: true, ...(appended.commit ? { commit: appended.commit } : {}) };
    } catch (e) {
      if (e instanceof RecordsRefusal) return refused(e.reason, e.message);
      throw e;
    }
  }

  /** Sends one job waiting for the owner back for one more round. `by` is the GitHub user who started the workflow. */
  async function sendBack(d: { repository: string; job: string; by: string; reason: string; /** Only if the job still waits as it did when the owner decided (J-179). */ waiting?: string }): Promise<{ ok: true; commit?: string } | Refused> {
    if (!JOB_ID.test(d.job)) return refused(CHALLENGE_RECORD_REFUSALS.badRequest, `${JSON.stringify(d.job)} is not a job ID`);
    if (d.reason.length > MAX_REASON || /[\u0000-\u0008\u000b-\u001f\u007f]/.test(d.reason)) {
      return refused(CHALLENGE_RECORD_REFUSALS.badRequest, `a reason is plain text of at most ${MAX_REASON} characters`);
    }
    const owner = o.factoryRepository.split("/")[0] ?? "";
    try {
      const ctx = await records.open(d.repository);
      const tested = await testedJobs(ctx.c, ctx.mainSha, [d.job]);
      const appended = await records.append(ctx, `send-back of ${d.job} by ${d.by}`,
        async (store): Promise<Awaited<ReturnType<typeof sendJobBack>> | Refused> => {
          if (d.waiting !== undefined && !(await waitingJobs(store, [d.job], async (j) => tested.has(j))).some((w) => w.id === d.waiting)) {
            return refused(CHALLENGE_RECORD_REFUSALS.notWaitingSo, `${d.job} does not wait as it did when the owner decided`);
          }
          return sendJobBack(store, d.job, { by: d.by, reason: d.reason, at: o.now() }, { owner, tested });
        });
      if (!appended.result.ok) return appended.result;
      return { ok: true, ...(appended.commit ? { commit: appended.commit } : {}) };
    } catch (e) {
      if (e instanceof RecordsRefusal) return refused(e.reason, e.message);
      throw e;
    }
  }

  /** J-216: records what the owner tells a refused job's next attempts, while it has some left. */
  async function advise(d: { repository: string; job: string; by: string; reason: string }): Promise<{ ok: true; commit?: string } | Refused> {
    if (!JOB_ID.test(d.job)) return refused(CHALLENGE_RECORD_REFUSALS.badRequest, `${JSON.stringify(d.job)} is not a job ID`);
    if (d.reason.length > MAX_REASON || /[\u0000-\u0008\u000b-\u001f\u007f]/.test(d.reason)) {
      return refused(CHALLENGE_RECORD_REFUSALS.badRequest, `a reason is plain text of at most ${MAX_REASON} characters`);
    }
    try {
      const appended = await records.append(await records.open(d.repository), `advice on ${d.job} by ${d.by}`,
        (store) => adviseJob(store, d.job, { by: d.by, reason: d.reason, at: o.now() }, { owner: o.factoryRepository.split("/")[0] ?? "" }));
      if (!appended.result.ok) return appended.result;
      return { ok: true, ...(appended.commit ? { commit: appended.commit } : {}) };
    } catch (e) {
      if (e instanceof RecordsRefusal) return refused(e.reason, e.message);
      throw e;
    }
  }

  /**
   * J-196: records the owner's answers to a project's findings, as one append. An answer to a finding that has changed since, or was
   * applied already, is left out and the others stand. Dismissals first: a job whose every finding is dismissed waits no more.
   */
  async function answer(d: { repository: string; by: string; answers: readonly FindingAnswer[] }): Promise<{ ok: true; done: string[]; left: LeftOut[]; commit?: string } | Refused> {
    const owner = o.factoryRepository.split("/")[0] ?? "";
    const word = (reason: string) => ({ by: d.by, reason, at: o.now() });
    try {
      const ctx = await records.open(d.repository);
      const jobs = [...new Set(d.answers.map((a) => a.job))].filter((j) => ctx.jobs.some((x) => x.id === j));
      const tested = await testedJobs(ctx.c, ctx.mainSha, jobs);
      const appended = await records.append(ctx, `the owner's answers to ${d.answers.length} finding(s)`, async (store) => {
        const { take, left } = settle(await openFindings(store, jobs, async (j) => tested.has(j)), d.answers);
        const done: string[] = [];
        // Thrown, so that nothing of the append is written: settle has checked that each of these can be done.
        const must = (what: string, r: { ok: true } | Refused) => { if (!r.ok) throw new RecordsRefusal(r.reason, r.detail); done.push(what); };
        for (const { finding: f, answer: a } of take) if (a.answer === "dismiss") must(`dismissed a finding of ${f.job}`, await dismissChallenge(store, f.challenge!, word(a.reason), { owner }));
        for (const job of jobs) {
          const said = take.filter((t) => t.finding.job === job && t.answer.answer === "answer");
          if (said.length === 0) continue;
          if (said[0]!.finding.kind === "advice") { must(`advised ${job}`, await adviseJob(store, job, word(said[0]!.answer.reason), { owner })); continue; }
          const missing = async (c: string) => String((await store.getNode(c))?.payload?.["missing"] ?? "");
          const reason = said.length === 1 ? said[0]!.answer.reason : (await Promise.all(said.map(async (t, i) => `${i + 1}. On "${await missing(t.finding.challenge!)}": ${t.answer.reason}`))).join("\n");
          must(`sent back ${job}`, await sendJobBack(store, job, word(reason), { owner, tested }));
        }
        return { done, left };
      });
      return { ok: true, ...appended.result, ...(appended.commit ? { commit: appended.commit } : {}) };
    } catch (e) {
      if (e instanceof RecordsRefusal) return refused(e.reason, e.message);
      throw e;
    }
  }

  return { recordChallenges, settleLast, dismiss, sendBack, advise, answer };
}
