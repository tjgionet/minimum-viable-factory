// J-148 (ADR-0047 point 6; kit 0.15.0 workflow outcomes): measures per delivered job. A job's delivery time is its
// final delivery's merge; before deliveries were recorded, the time each required check had first passed for its
// tests. Its lead time runs from its creation (J-124's createdAt). Tests: tests/J-148.
import type { CheckType, GraphStore } from "../store/graph-store.ts";
import { DELIVERY } from "../store/deliveries.ts";

export interface DeliveryMeasures { delivered: number; leadTimeHours: number | null; perWeek: number; costPerDelivered: number | null }

/** Each delivered job's delivery time. */
export async function jobDeliveredAt(store: GraphStore, requiredChecks: readonly CheckType[]): Promise<Map<string, Date>> {
  const out = new Map<string, Date>();
  for (const d of await store.listNodes({ graph: "exploration", kind: DELIVERY })) {
    if (d.payload?.["final"] !== true) continue;
    const job = String(d.payload?.["job"]), at = new Date(String(d.payload?.["mergedAt"]));
    if (!out.has(job) || at < out.get(job)!) out.set(job, at);
  }
  for (const j of await store.listNodes({ graph: "prd", kind: "job" })) {
    if (out.has(j.id)) continue;
    const first = new Map<string, number>();
    for (const e of await store.listEdges({ kind: "proves", dst: j.id })) {
      for (const ev of await store.listEvidence(e.src)) {
        if (!ev.passed) continue;
        const t = ev.runAt.getTime();
        if (!first.has(ev.checkType) || t < first.get(ev.checkType)!) first.set(ev.checkType, t);
      }
    }
    if (requiredChecks.every((c) => first.has(c))) out.set(j.id, new Date(Math.max(...requiredChecks.map((c) => first.get(c)!))));
  }
  return out;
}

/** Delivered jobs in the period: how many, the median lead time, per week, and the runs' cost per delivered job. */
export async function deliveryMeasures(store: GraphStore, requiredChecks: readonly CheckType[], periodStart: Date, periodEnd: Date): Promise<DeliveryMeasures> {
  const at = await jobDeliveredAt(store, requiredChecks);
  const inPeriod = [...at].filter(([, t]) => t >= periodStart && t < periodEnd);
  const leads: number[] = [];
  for (const [job, t] of inPeriod) {
    const created = (await store.getNode(job))?.payload?.["createdAt"];
    if (typeof created === "string") leads.push((t.getTime() - new Date(created).getTime()) / 3_600_000);
  }
  leads.sort((a, b) => a - b);
  const median = leads.length === 0 ? null : leads.length % 2 === 1 ? leads[(leads.length - 1) / 2]! : (leads[leads.length / 2 - 1]! + leads[leads.length / 2]!) / 2;
  const weeks = Math.max((periodEnd.getTime() - periodStart.getTime()) / (7 * 86_400_000), 1 / 7);
  let cost = 0;
  for (const r of await store.listRuns()) if (r.startedAt >= periodStart && r.startedAt < periodEnd) cost += r.usage.costUsd ?? 0;
  return { delivered: inPeriod.length, leadTimeHours: median === null ? null : Math.round(median * 10) / 10, perWeek: Math.round((inPeriod.length / weeks) * 100) / 100, costPerDelivered: inPeriod.length === 0 ? null : Math.round((cost / inPeriod.length) * 100) / 100 };
}
