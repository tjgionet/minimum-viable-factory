// A product's jobs and the next one to build (J-106, ADR-0022). The jobs and their records are read in product-store.ts,
// which runs nothing on the computer, so the console can carry it (J-182); choosing the next job needs the coordinator.
import { buildBrief, dispatchNext, type Brief } from "../coordinator/coordinator.ts";
import type { ReadState } from "../store/records.ts";
import { PRODUCT_CHECKS, productStore, type ProductJob } from "./product-store.ts";
export * from "./product-store.ts";

/** The top job on the product's frontier, or the one asked for if it is there, and its brief, assembled by the coordinator; undefined if none. */
export async function nextProductJob(jobs: readonly ProductJob[], now: Date, records?: ReadState, capChars = 16_000, only?: string): Promise<{ job: ProductJob; brief: Brief } | undefined> {
  const store = await productStore(jobs, records);
  const next = await dispatchNext(store, PRODUCT_CHECKS, now, only);
  if (next === undefined) return undefined;
  const brief = await buildBrief(store, next.intentId, { changedSince: () => true, capChars });
  return { job: jobs.find((j) => j.id === next.jobId)!, brief };
}
