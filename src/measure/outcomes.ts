// Workflow outcomes are computed, not estimated (PRD-005, J-502). A port of the kit's `job_proven_at` and the WO1,
// WO2, WO4, and WO5 rows of `workflow_outcomes` (kit schema.sql, SPEC section 14), over the 30 days before `now`:
// - WO1: median hours from a job's creation (payload.createdAt) to its proof, the time of its latest evidence for a
//   required check, for jobs proven in the period.
// - WO2: jobs proven in the period, per week.
// - WO4: of the claims in the period whose worker reported success, the share whose job is proven.
// - WO5: cost, and model calls, of the runs started in the period, per job proven in it.
// A rate over proven jobs or claims with nothing to divide by has no value (null), as NULLIF gives in the kit.
import type { CheckType, GraphStore, OutcomeValue, OutcomesRecord } from "../store/graph-store.ts";
import { provenJobIds } from "../proof/proven.ts";

export type Outcomes = OutcomesRecord;

const PERIOD_DAYS = 30;
const DAY_MS = 24 * 60 * 60_000;

const round = (x: number, places: number) => Math.round(x * 10 ** places) / 10 ** places;
const inPeriod = (t: Date, start: Date, end: Date) => t.getTime() >= start.getTime() && t.getTime() < end.getTime();

function median(xs: number[]): number | null {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

/** Each proven job's creation and proof times (kit `job_proven_at`). */
export async function jobProvenAt(store: GraphStore, requiredChecks: readonly CheckType[], now: Date) {
  const out: { jobId: string; createdAt: Date | undefined; provenAt: Date }[] = [];
  for (const jobId of await provenJobIds(store, requiredChecks, now)) {
    let latest: Date | undefined;
    for (const p of await store.listEdges({ kind: "proves", dst: jobId })) {
      for (const ev of await store.listEvidence(p.src)) {
        if (!requiredChecks.includes(ev.checkType)) continue;
        if (!latest || ev.runAt.getTime() > latest.getTime()) latest = ev.runAt;
      }
    }
    if (!latest) continue;
    const created = (await store.getNode(jobId))?.payload?.["createdAt"];
    out.push({ jobId, createdAt: typeof created === "string" ? new Date(created) : undefined, provenAt: latest });
  }
  return out;
}

export async function computeOutcomes(store: GraphStore, requiredChecks: readonly CheckType[], now: Date): Promise<Outcomes> {
  const periodEnd = now;
  const periodStart = new Date(now.getTime() - PERIOD_DAYS * DAY_MS);
  const proven = (await jobProvenAt(store, requiredChecks, now)).filter((j) => inPeriod(j.provenAt, periodStart, periodEnd));
  const provenNow = new Set(await provenJobIds(store, requiredChecks, now));
  const jobs = proven.length;

  const leads = proven.filter((j) => j.createdAt !== undefined).map((j) => (j.provenAt.getTime() - j.createdAt!.getTime()) / 3_600_000);
  const lead = median(leads);
  const weeks = Math.max((periodEnd.getTime() - periodStart.getTime()) / (7 * DAY_MS), 1 / 7);

  let reported = 0;
  let confirmed = 0;
  for (const c of await store.listClaims()) {
    if (c.reportedSuccess !== true || !inPeriod(c.claimedAt, periodStart, periodEnd)) continue;
    reported++;
    const spawned = (await store.listEdges({ kind: "spawns", src: c.intentId })).map((e) => e.dst);
    if (spawned.some((j) => provenNow.has(j))) confirmed++;
  }

  const runs = (await store.listRuns()).filter((r) => inPeriod(r.startedAt, periodStart, periodEnd));
  const cost = runs.reduce((sum, r) => sum + r.usage.costUsd, 0);
  const calls = runs.reduce((sum, r) => sum + r.usage.calls, 0);

  const values: OutcomeValue[] = [
    { outcome: "WO1", measure: "Median lead time, hours", value: lead === null ? null : round(lead, 1) },
    { outcome: "WO2", measure: "Jobs proven per week", value: round(jobs / weeks, 2) },
    { outcome: "WO4", measure: "Claim accuracy", value: reported === 0 ? null : round(confirmed / reported, 3) },
    { outcome: "WO5-cost", measure: "Cost per proven job, USD", value: jobs === 0 ? null : round(cost / jobs, 2) },
    { outcome: "WO5-calls", measure: "Model calls per proven job", value: jobs === 0 ? null : round(calls / jobs, 1) },
  ];
  return { computedAt: now, periodStart, periodEnd, values };
}

/** Each run records its outcomes; the file store keeps them in state/outcomes.jsonl. */
export async function recordOutcomes(store: GraphStore, outcomes: Outcomes): Promise<void> {
  await store.recordOutcomes(outcomes);
}

const PLACES: Record<string, number> = { "WO1": 1, "WO2": 2, "WO4": 3, "WO5-cost": 2, "WO5-calls": 1 };

/** The outcomes as they appear in a run's summary. */
export function runSummary(outcomes: Outcomes): string {
  const lines = [`Workflow outcomes, ${outcomes.periodStart.toISOString().slice(0, 10)} to ${outcomes.periodEnd.toISOString().slice(0, 10)}:`];
  for (const v of outcomes.values) {
    const shown = v.value === null ? "no value" : v.value.toFixed(PLACES[v.outcome] ?? 2);
    lines.push(`- ${v.outcome} ${v.measure}: ${shown}`);
  }
  return lines.join("\n");
}
