// J-219 (ADR-0054 point 3): a job's tests, accepted by the gate and not yet on the product's main. They wait at the commit of
// their pull request, and reach main with the job's code. Tests already on main come before them. Tests: tests/J-219.
import { randomUUID } from "node:crypto";
import { REFUSED_ATTEMPT } from "./attempts.ts";
import { DELIVERY, deliveredJobIds } from "./deliveries.ts";
import type { GraphStore } from "./graph-store.ts";

export interface HeldTests { job: string; commit: string; pr: string; /** testsHash of the files at the commit. */ sha256: string }

/**
 * The tests held for each job that has not been delivered: the ones accepted last. J-251: tests that were refused after they were
 * accepted are held no more, and are written again.
 */
export async function heldTests(store: GraphStore): Promise<Map<string, HeldTests>> {
  const refused = new Map<string, string>();
  for (const n of await store.listNodes({ graph: "exploration", kind: REFUSED_ATTEMPT })) {
    const job = String(n.payload?.["jobId"]), at = String(n.payload?.["at"] ?? "");
    if (n.payload?.["stage"] === "tests" && at > (refused.get(job) ?? "")) refused.set(job, at);
  }
  return new Map([...await acceptedTests(store)].filter(([job, h]) => !refused.has(job) || h.at > refused.get(job)!).map(([job, { at: _, ...h }]) => [job, h]));
}

/** The tests accepted last for each job that has not been delivered, held or not. */
export async function acceptedTests(store: GraphStore): Promise<Map<string, HeldTests & { at: string }>> {
  const delivered = new Set(await deliveredJobIds(store));
  const out = new Map<string, HeldTests & { at: string }>();
  for (const d of await store.listNodes({ graph: "exploration", kind: DELIVERY })) {
    const p = d.payload ?? {}, job = String(p["job"]), at = String(p["mergedAt"] ?? "");
    if (p["stage"] !== "tests" || typeof p["heldAt"] !== "string" || typeof p["testsSha256"] !== "string" || delivered.has(job)) continue;
    if (at >= (out.get(job)?.at ?? "")) out.set(job, { job, commit: p["heldAt"], pr: String(p["pr"]), sha256: p["testsSha256"], at });
  }
  return out;
}

/** J-219 (ADR-0054 point 5): a job that passed, and no longer fits a main that moved. Not one of its tries. */
export const CLASH = "clash";
export async function recordClash(store: GraphStore, c: { job: string; detail: string; pr?: string; at: Date }): Promise<void> {
  await store.addNode({ id: randomUUID(), graph: "exploration", kind: CLASH, title: `${c.job} no longer fits main`,
    payload: { jobId: c.job, detail: c.detail, ...(c.pr === undefined ? {} : { pr: c.pr }), at: c.at.toISOString() } });
}
