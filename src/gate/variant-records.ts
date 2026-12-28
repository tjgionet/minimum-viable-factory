// J-212 (ADR-0052): the gate's write of a search's report, through src/gate/product-records.ts like every records write.
// Tests: tests/J-212.
import type { GateAppOptions } from "./product-writer.ts";
import { productRecords, RecordsRefusal } from "./product-records.ts";
import type { SearchReport } from "../search/variant-search.ts";
import { checkSearch, recordVariantSearch } from "../store/variant-searches.ts";

export const VARIANT_REFUSALS = { badReport: "bad_report" } as const;

export function variantRecords(o: GateAppOptions) {
  const records = productRecords(o);
  return {
    async record(r: { repository: string; report: unknown }): Promise<{ ok: true; commit?: string } | { ok: false; reason: string; detail: string }> {
      let report: SearchReport;
      try { report = checkSearch(r.report); } catch (e) { return { ok: false, reason: VARIANT_REFUSALS.badReport, detail: (e as Error).message }; }
      try {
        const ctx = await records.open(r.repository);
        const { commit } = await records.append(ctx, `search for more like ${report.fault}`, (store) => recordVariantSearch(store, report, o.now()));
        return { ok: true, ...(commit ? { commit } : {}) };
      } catch (e) {
        if (e instanceof RecordsRefusal) return { ok: false, reason: e.reason, detail: e.message };
        throw e;
      }
    },
  };
}
