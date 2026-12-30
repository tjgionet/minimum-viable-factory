// J-249 (ADR-0058 points 2 and 4): the gate takes the version the owner liked as the product's first, when each of its rules is
// proven on main and the rule's test was seen to fail on a broken copy. The report comes from a job that ran the product's
// code: it is data, checked whole before anything is written. Tests: tests/J-249.
import { PRODUCT_CHECKS } from "../build-job/product-jobs.ts";
import { RESULTS, RULE, sourcePath, type CopiesReport } from "../measure/broken-copies.ts";
import { provenCriterionIds } from "../proof/tree.ts";
import { recordFirstVersion } from "../store/first-versions.ts";
import { productRecords, RecordsRefusal } from "./product-records.ts";
import type { GateAppOptions } from "./product-writer.ts";

export const FIRST_VERSION_REFUSALS = { badReport: "bad_report", notMain: "not_main", unknownJob: "unknown_job", notProven: "not_proven", notShown: "promise_not_shown" } as const;

const keys = (v: unknown, want: string) => typeof v === "object" && v !== null && !Array.isArray(v) && Object.keys(v).sort().join() === want;
/** Throws unless the value is a whole report. */
export function checkCopiesReport(v: unknown): CopiesReport {
  if (!keys(v, "commit,copies")) throw new Error("not a report of broken copies");
  const r = v as CopiesReport;
  if (typeof r.commit !== "string" || !/^[0-9a-f]{40}$/.test(r.commit) || !Array.isArray(r.copies) || r.copies.length > 1000) throw new Error("the report names no commit or no copies");
  for (const c of r.copies) if (!keys(c, "criterion,path,result") || typeof c.criterion !== "string" || !RULE.test(c.criterion) || !sourcePath(c.path) || !RESULTS.includes(c.result)) throw new Error("a copy is not a rule, a source file and a result");
  return r;
}

export function firstVersionRecords(o: GateAppOptions) {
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
