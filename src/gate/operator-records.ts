// J-242 (ADR-0056): the gate's write of the operator's report, through src/gate/product-records.ts like every records write.
// Tests: tests/J-242.
import type { GateAppOptions } from "./product-writer.ts";
import { productRecords, RecordsRefusal } from "./product-records.ts";
import { checkOperatorReport, recordOperatorReport, type OperatorReport } from "../store/operator-reports.ts";

export const OPERATOR_REFUSALS = { badReport: "bad_report" } as const;

export function operatorRecords(o: GateAppOptions) {
  const records = productRecords(o);
  return {
    async record(r: { repository: string; report: unknown }): Promise<{ ok: true; commit?: string } | { ok: false; reason: string; detail: string }> {
      let report: OperatorReport;
      try { report = checkOperatorReport(r.report); } catch (e) { return { ok: false, reason: OPERATOR_REFUSALS.badReport, detail: (e as Error).message }; }
      try {
        const ctx = await records.open(r.repository);
        const { commit } = await records.append(ctx, `the operator's report ${report.cause}`, (store) => recordOperatorReport(store, report, o.now()));
        return { ok: true, ...(commit ? { commit } : {}) };
      } catch (e) {
        if (e instanceof RecordsRefusal) return { ok: false, reason: e.reason, detail: e.message };
        throw e;
      }
    },
  };
}
