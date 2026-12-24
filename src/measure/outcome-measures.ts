// J-138 (ADR-0045 point 8, ADR-0047 point 6; a port of kit 0.15.0's outcome_met_at, outcome_measures and
// outcome_workflow_outcomes): measures per met outcome. Tests: tests/J-138.
import type { CheckType, GraphStore } from "../store/graph-store.ts";
import { replacedCriteria } from "../planning/criteria.ts";
import { metOutcomeIds } from "../proof/tree.ts";

export interface OutcomeMeasure { outcome: string; jobs: number; createdAt: string | null; metAt: string | null; leadTimeHours: number | null }

/** Each outcome: its jobs (those pursuing criteria serving its lines), when the first was created, and when it was met. */
export async function outcomeMeasures(store: GraphStore, requiredChecks: readonly CheckType[], now: Date): Promise<OutcomeMeasure[]> {
  const met = new Set(await metOutcomeIds(store, requiredChecks, now));
  const replaced = await replacedCriteria(store as never);
  const out: OutcomeMeasure[] = [];
  for (const o of (await store.listNodes({ graph: "prd", kind: "outcome" })).sort((a, b) => a.id.localeCompare(b.id))) {
    const lines = (await store.listEdges({ kind: "part_of", dst: o.id })).map((e) => e.src);
    const criteria = new Set<string>();
    for (const l of lines) for (const e of await store.listEdges({ kind: "serves", dst: l })) if (!replaced.has(e.src)) criteria.add(e.src);
    const jobs = new Set<string>();
    for (const c of criteria) for (const e of await store.listEdges({ kind: "pursues", dst: c })) jobs.add(e.src);
    let created: string | null = null;
    for (const j of jobs) {
      const at = (await store.getNode(j))?.payload?.["createdAt"];
      if (typeof at === "string" && (created === null || at < created)) created = at;
    }
    let metAt: string | null = null;
    if (met.has(o.id)) {
      let latest = 0;
      for (const c of criteria) for (const e of await store.listEdges({ kind: "proves", dst: c })) {
        for (const ev of await store.listEvidence(e.src)) if (ev.checkType === "integration" && ev.passed) latest = Math.max(latest, ev.runAt.getTime());
      }
      if (latest > 0) metAt = new Date(latest).toISOString();
    }
    const lead = created !== null && metAt !== null ? Math.round(((Date.parse(metAt) - Date.parse(created)) / 3_600_000) * 10) / 10 : null;
    out.push({ outcome: o.id, jobs: jobs.size, createdAt: created, metAt, leadTimeHours: lead });
  }
  return out;
}

/** WO1, WO2 and WO5 per met outcome, for outcomes met in the period. */
export async function outcomeWorkflowOutcomes(store: GraphStore, requiredChecks: readonly CheckType[], periodStart: Date, periodEnd: Date):
  Promise<{ met: number; leadTimeHours: number | null; perWeek: number; costPerMet: number | null }> {
  const all = await outcomeMeasures(store, requiredChecks, periodEnd);
  const inPeriod = all.filter((m) => m.metAt !== null && Date.parse(m.metAt) >= periodStart.getTime() && Date.parse(m.metAt) < periodEnd.getTime());
  const leads = inPeriod.map((m) => m.leadTimeHours).filter((x): x is number => x !== null).sort((a, b) => a - b);
  const median = leads.length === 0 ? null : leads.length % 2 === 1 ? leads[(leads.length - 1) / 2]! : (leads[leads.length / 2 - 1]! + leads[leads.length / 2]!) / 2;
  const weeks = Math.max((periodEnd.getTime() - periodStart.getTime()) / (7 * 86_400_000), 1 / 7);
  let cost = 0;
  for (const r of await store.listRuns()) if (r.startedAt >= periodStart && r.startedAt < periodEnd) cost += r.usage.costUsd ?? 0;
  return { met: inPeriod.length, leadTimeHours: median, perWeek: Math.round((inPeriod.length / weeks) * 100) / 100, costPerMet: inPeriod.length === 0 ? null : Math.round((cost / inPeriod.length) * 100) / 100 };
}
