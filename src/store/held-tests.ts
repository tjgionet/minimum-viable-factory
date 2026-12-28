// J-219 (ADR-0054 point 3): a job's tests, accepted by the gate and not yet on the product's main. They wait at the commit of
// their pull request, and reach main with the job's code. Tests already on main come before them. Tests: tests/J-219.
import { randomUUID } from "node:crypto";
import { DELIVERY, deliveredJobIds } from "./deliveries.ts";
import type { GraphStore } from "./graph-store.ts";

export interface HeldTests { job: string; commit: string; pr: string; /** testsHash of the files at the commit. */ sha256: string }

/** The tests held for each job that has not been delivered: the ones accepted last. */
export async function heldTests(store: GraphStore): Promise<Map<string, HeldTests>> {
  const delivered = new Set(await deliveredJobIds(store));
  const out = new Map<string, HeldTests & { at: string }>();
  for (const d of await store.listNodes({ graph: "exploration", kind: DELIVERY })) {
    const p = d.payload ?? {}, job = String(p["job"]), at = String(p["mergedAt"] ?? "");
    if (p["stage"] !== "tests" || typeof p["heldAt"] !== "string" || typeof p["testsSha256"] !== "string" || delivered.has(job)) continue;
    if (at >= (out.get(job)?.at ?? "")) out.set(job, { job, commit: p["heldAt"], pr: String(p["pr"]), sha256: p["testsSha256"], at });
  }
  return new Map([...out].map(([job, { at: _, ...h }]) => [job, h]));
}

/** J-219 (ADR-0054 point 5): a job that passed, and no longer fits a main that moved. Not one of its tries. */
export const CLASH = "clash";
export async function recordClash(store: GraphStore, c: { job: string; detail: string; pr?: string; at: Date }): Promise<void> {
  await store.addNode({ id: randomUUID(), graph: "exploration", kind: CLASH, title: `${c.job} no longer fits main`,
    payload: { jobId: c.job, detail: c.detail, ...(c.pr === undefined ? {} : { pr: c.pr }), at: c.at.toISOString() } });
}
