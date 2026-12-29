// J-212 (ADR-0052): the gate's write of a search's report, through src/gate/product-records.ts like every records write.
// Tests: tests/J-212.
import type { GraphStore } from "../store/graph-store.ts";
import type { GateAppOptions } from "./product-writer.ts";
import { productRecords, RecordsRefusal } from "./product-records.ts";
import { checkSearch, checkUntold, recordUntold, recordVariantSearch } from "../store/variant-searches.ts";

export const VARIANT_REFUSALS = { badReport: "bad_report" } as const;

export function variantRecords(o: GateAppOptions) {
  const records = productRecords(o);
  return {
    async record(r: { repository: string; report: unknown }): Promise<{ ok: true; commit?: string } | { ok: false; reason: string; detail: string }> {
      let fault: string, write: (store: GraphStore) => Promise<string>;
      try {
        // J-225: a fault that could not be told is no search, and says so by its fields.
        if (typeof r.report === "object" && r.report !== null && "missing" in r.report) {
          const report = checkUntold(r.report);
          [fault, write] = [report.fault, (store) => recordUntold(store, report, o.now())];
        } else {
          const report = checkSearch(r.report);
          [fault, write] = [report.fault, (store) => recordVariantSearch(store, report, o.now())];
        }
      } catch (e) { return { ok: false, reason: VARIANT_REFUSALS.badReport, detail: (e as Error).message }; }
      try {
        const ctx = await records.open(r.repository);
        const { commit } = await records.append(ctx, `search for more like ${fault}`, write);
        return { ok: true, ...(commit ? { commit } : {}) };
      } catch (e) {
        if (e instanceof RecordsRefusal) return { ok: false, reason: e.reason, detail: e.message };
        throw e;
      }
    },
  };
}
