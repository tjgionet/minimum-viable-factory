// J-249 (ADR-0058 points 2 and 4): the gate takes the version the owner liked as the product's first, when each of its rules is
// proven on main and the rule's test was seen to fail on a broken copy. The report comes from a job that ran the product's
// code: it is data, checked whole before anything is written. Tests: tests/J-249.
// J-260 (ADR-0058 point 2): and when a review read it, no challenge on it is open, and every mandate that binds the product is
// met, waived or guidance. Tests: tests/J-260.
import { PRODUCT_CHECKS, productStore } from "../build-job/product-jobs.ts";
import { RESULTS, RULE, sourcePath, type CopiesReport } from "../measure/broken-copies.ts";
import type { EnterpriseMandate } from "../enterprise/mandates.ts";
import { mandateStatus, provenCriterionIds } from "../proof/tree.ts";
import { REVIEW_RECORD } from "../reviewer/rounds.ts";
import { challengesRaisedOn } from "../store/challenges.ts";
import { readRecords } from "../store/github-records.ts";
import type { GraphStore } from "../store/graph-store.ts";
import { recordFirstVersion } from "../store/first-versions.ts";
import { productRecords, RecordsRefusal } from "./product-records.ts";
import type { GateAppOptions } from "./product-writer.ts";

export const FIRST_VERSION_REFUSALS = { badReport: "bad_report", notMain: "not_main", unknownJob: "unknown_job", notProven: "not_proven", notShown: "promise_not_shown", notReviewed: "not_reviewed", challenged: "open_challenge", mandate: "requirement_not_met" } as const;

const keys = (v: unknown, want: string) => typeof v === "object" && v !== null && !Array.isArray(v) && Object.keys(v).sort().join() === want;
/** Throws unless the value is a whole report. */
export function checkCopiesReport(v: unknown): CopiesReport {
  if (!keys(v, "commit,copies")) throw new Error("not a report of broken copies");
  const r = v as CopiesReport;
  if (typeof r.commit !== "string" || !/^[0-9a-f]{40}$/.test(r.commit) || !Array.isArray(r.copies) || r.copies.length > 1000) throw new Error("the report names no commit or no copies");
  for (const c of r.copies) if (!keys(c, "criterion,path,result") || typeof c.criterion !== "string" || !RULE.test(c.criterion) || !sourcePath(c.path) || !RESULTS.includes(c.result)) throw new Error("a copy is not a rule, a source file and a result");
  return r;
}

/** What a version must also have passed (J-260). The workflow always asks for it. */
export interface MustPass { mandates: readonly EnterpriseMandate[]; waived(product: string, now: Date): { has(mandate: string): boolean } }

/** Why a version may not be taken yet, or undefined. */
async function notPassed(store: GraphStore, job: string, withMandates: GraphStore, waived: { has(mandate: string): boolean }, now: Date): Promise<RecordsRefusal | undefined> {
  const reviews = await store.listNodes({ graph: "exploration", kind: REVIEW_RECORD });
  if (!reviews.some((n) => (n.payload?.["jobs"] as unknown[] | undefined)?.includes(job))) return new RecordsRefusal(FIRST_VERSION_REFUSALS.notReviewed, `no review has read ${job}: start the Reviewer workflow for its outcome first`);
  const open = await challengesRaisedOn(store, job);
  if (open.length > 0) return new RecordsRefusal(FIRST_VERSION_REFUSALS.challenged, `open on ${job}: ${open.map((c) => `${c.id} (${c.title ?? ""})`).join("; ")}. Change what each names, or dismiss it with a reason (the Product records workflow)`);
  const bad = [...await mandateStatus(withMandates, now, waived)].filter(([, s]) => s !== "met" && s !== "waived" && s !== "guidance");
  return bad.length === 0 ? undefined : new RecordsRefusal(FIRST_VERSION_REFUSALS.mandate, bad.map(([m, s]) => `${m} is ${s}`).join(", "));
}

export function firstVersionRecords(o: GateAppOptions, must?: MustPass) {
  const records = productRecords(o);
  return {
    async record(r: { repository: string; job: string; report: CopiesReport }): Promise<{ ok: true; commit?: string } | { ok: false; reason: string; detail: string }> {
      let report: CopiesReport;
      try { report = checkCopiesReport(r.report); } catch (e) { return { ok: false, reason: FIRST_VERSION_REFUSALS.badReport, detail: (e as Error).message }; }
      try {
        const ctx = await records.open(r.repository);
        if (ctx.mainSha !== report.commit) throw new RecordsRefusal(FIRST_VERSION_REFUSALS.notMain, `the copies were made from ${report.commit}, and main is at ${ctx.mainSha}`);
        const job = ctx.jobs.find((j) => j.id === r.job);
        if (job === undefined) throw new RecordsRefusal(FIRST_VERSION_REFUSALS.unknownJob, `${r.job} is not in ${r.repository}'s graph.md`);
        const rules = job.pursues !== undefined ? [...job.pursues] : job.criteria.map((_, i) => `${job.id}#${i + 1}`);
        const { commit } = await records.append(ctx, `${job.id}: the version the owner liked, at ${report.commit}`, async (store) => {
          if (must !== undefined) {
            const texts = (await readRecords(ctx.c.call)).texts;
            const no = await notPassed(store, job.id, await productStore(ctx.jobs, (f) => texts.get(f), { mandates: must.mandates }), must.waived(r.repository, o.now()), o.now());
            if (no !== undefined) throw no;
          }
          const proven = new Set(await provenCriterionIds(store, PRODUCT_CHECKS, o.now()));
          const red = rules.filter((c) => !proven.has(c));
          if (red.length > 0) throw new RecordsRefusal(FIRST_VERSION_REFUSALS.notProven, `not proven on main: ${red.join(", ")}`);
          const bare = rules.filter((c) => { const own = report.copies.filter((x) => x.criterion === c); return own.some((x) => x.result === "missed") || !own.some((x) => x.result === "caught"); });
          if (bare.length > 0) throw new RecordsRefusal(FIRST_VERSION_REFUSALS.notShown, `no broken copy shows that the test would fail, or one was missed: ${bare.join(", ")}`);
          await recordFirstVersion(store, { ...report, job: job.id, at: o.now().toISOString() });
        });
        return { ok: true, ...(commit ? { commit } : {}) };
      } catch (e) {
        if (e instanceof RecordsRefusal) return { ok: false, reason: e.reason, detail: e.message };
        throw e;
      }
    },
  };
}
