// J-124 (kit SPEC section 14; MEASURING.md): a product's workflow outcomes, computed from its records by the existing
// port of the kit's `workflow_outcomes` (src/measure/outcomes.ts): lead time (WO1) from each job's creation, the time
// the product owner's work that proposed it was recorded, and cost per proven job (WO5) from the run records the
// gate's ledger step writes for every agent workflow run.
import type { GraphStore } from "../store/graph-store.ts";
import type { ReadState } from "../store/records.ts";
import { AGENT_WORK_RECORD } from "../store/agent-work.ts";
import { parseProductJobs, PRODUCT_CHECKS, productStore, type ProductJob } from "../build-job/product-jobs.ts";
import { computeOutcomes, type Outcomes } from "./outcomes.ts";

/** When each job was proposed: the earliest product-owner work record that names it. */
export async function jobsCreatedAt(store: GraphStore): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const n of await store.listNodes({ graph: "exploration", kind: AGENT_WORK_RECORD })) {
    const p = n.payload as { role?: unknown; jobs?: unknown; at?: unknown } | undefined;
    if (p?.role !== "product-owner" || !Array.isArray(p.jobs) || typeof p.at !== "string") continue;
    for (const j of p.jobs) if (typeof j === "string" && (!out.has(j) || p.at < out.get(j)!)) out.set(j, p.at);
  }
  return out;
}

/** The product's outcomes over the 30 days before now, and what they rest on. */
export async function productMeasures(jobs: readonly ProductJob[], records: ReadState, now: Date):
  Promise<{ outcomes: Outcomes; runs: number; unpricedCalls: number; jobsWithCreation: number }> {
  const first = await productStore(jobs, records);
  const createdAt = await jobsCreatedAt(first);
  const store = await productStore(jobs, records, { createdAt });
  const runs = await store.listRuns();
  return {
    outcomes: await computeOutcomes(store, PRODUCT_CHECKS, now),
    runs: runs.length,
    unpricedCalls: runs.reduce((n, r) => n + (r.usage.unpricedCalls ?? 0), 0),
    jobsWithCreation: createdAt.size,
  };
}

export { parseProductJobs };
