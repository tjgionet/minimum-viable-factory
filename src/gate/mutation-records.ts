// J-172 (ADR-0033 point 3): the gate records a mutation run in the product's records. The report comes from a job that
// ran the product's code: it is data, checked whole before anything is written. Tests: tests/J-172.
import type { GateAppOptions } from "./product-writer.ts";
import { productRecords, RecordsRefusal } from "./product-records.ts";
import type { MutationReport } from "../measure/mutation.ts";
import { checkReport, recordMutationRun } from "../store/mutation-runs.ts";

export const MUTATION_REFUSALS = { badReport: "bad_report" } as const;

export function mutationRecords(o: GateAppOptions) {
  const records = productRecords(o);
  return {
    async record(r: { repository: string; report: MutationReport }): Promise<{ ok: true; commit?: string } | { ok: false; reason: string; detail: string }> {
      let report: MutationReport;
      try { report = checkReport(r.report); } catch (e) { return { ok: false, reason: MUTATION_REFUSALS.badReport, detail: (e as Error).message }; }
      try {
        const ctx = await records.open(r.repository);
        const { commit } = await records.append(ctx, `mutation run at ${report.commit}`, (store) => recordMutationRun(store, report, o.now()));
        return { ok: true, ...(commit ? { commit } : {}) };
      } catch (e) {
        if (e instanceof RecordsRefusal) return { ok: false, reason: e.reason, detail: e.message };
        throw e;
      }
    },
  };
}
