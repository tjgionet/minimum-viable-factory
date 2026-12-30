// A product's jobs and the next one to build (J-106, ADR-0022). The jobs and their records are read in product-store.ts,
// which runs nothing on the computer, so the console can carry it (J-182); choosing the next job needs the coordinator.
import { buildBrief, dispatchNext, type Brief } from "../coordinator/coordinator.ts";
import { underAnchors, type ChangedSince } from "../proof/stale.ts";
import type { ReadState } from "../store/records.ts";
import { PRODUCT_CHECKS, productStore, type ProductJob } from "./product-store.ts";
export * from "./product-store.ts";

/**
 * The top job on the product's frontier, or the one asked for if it is there, and its brief, assembled by the coordinator; undefined if none.
 * J-257: with what changed on main since a commit, the brief has what earlier jobs learned about its files; without it, every one is stale.
 */
export async function nextProductJob(jobs: readonly ProductJob[], now: Date, records?: ReadState, capChars = 16_000, only?: string, changedSince?: ChangedSince): Promise<{ job: ProductJob; brief: Brief } | undefined> {
  const store = await productStore(jobs, records);
  const next = await dispatchNext(store, PRODUCT_CHECKS, now, only);
  if (next === undefined) return undefined;
  const job = jobs.find((j) => j.id === next.jobId)!, changed = new Map<string, readonly string[] | undefined>();
  if (changedSince !== undefined) for (const n of await store.listNodes({ graph: "exploration", kind: "fact" })) {
    const commit = String(n.payload?.["commit"] ?? "");
    if (!changed.has(commit) && (await store.listAnchors(n.id)).some((a) => underAnchors(a, job.anchors))) changed.set(commit, await changedSince(commit));
  }
  const brief = await buildBrief(store, next.intentId, { changedSince: (commit, path) => changed.get(commit)?.includes(path) ?? true, capChars });
  return { job, brief };
}
