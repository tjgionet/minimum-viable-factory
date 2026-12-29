// J-142 (ADR-0045 point 7): the proof check's verdict, from the whole tree; the CI's checks say whether tests pass, this
// says whether every criterion has a test and every test naming it passes. Tests: tests/J-142.
import type { CheckType, GraphStore } from "../store/graph-store.ts";
import { replacedCriteria } from "../planning/criteria.ts";
import type { MandateWaiver } from "../enterprise/waivers.ts";
import { deliveredJobIds } from "../store/deliveries.ts";
import { mandateStatus, provenCriterionIds, sourceStatus } from "./tree.ts";

/** waived: the mandates a current waiver accepts for now (J-166); absent when there is none. */
export interface ProofVerdict { green: boolean; summary: string[]; waived?: string[] }

/**
 * J-195: the live criteria that only wait to be built: no test names them, and no job that pursues them is delivered. A
 * job's code is judged without them. One with a red test, or whose job was delivered without a test, is not waiting.
 */
export async function notYetBuilt(store: GraphStore, requiredChecks: readonly CheckType[]): Promise<Set<string>> {
  const delivered = new Set(await deliveredJobIds(store, requiredChecks));
  const out = new Set<string>();
  for (const c of await store.listNodes({ graph: "prd", kind: "criterion" })) {
    if ((await store.listEdges({ kind: "proves", dst: c.id })).length > 0) continue;
    const jobs = (await store.listEdges({ kind: "pursues", dst: c.id })).map((e) => e.src);
    if (jobs.length > 0 && jobs.every((j) => !delivered.has(j))) out.add(c.id);
  }
  return out;
}

/** Green only when every line is met or replaced, every live criterion proven, and no mandate unmet or unserved. */
export async function proofVerdict(store: GraphStore, requiredChecks: readonly CheckType[], now: Date,
  o: { allowRed?: ReadonlySet<string>; waived?: ReadonlyMap<string, MandateWaiver> } = {}): Promise<ProofVerdict> {
  const allow = o.allowRed ?? new Set<string>();
  const summary: string[] = [];
  const proven = new Set(await provenCriterionIds(store, requiredChecks, now));
  const replaced = await replacedCriteria(store as never);
  for (const c of await store.listNodes({ graph: "prd", kind: "criterion" })) {
    if (c.status === "superseded") continue; // J-237: a revision removed it, and only the records still name it
    if (replaced.has(c.id) || proven.has(c.id) || allow.has(c.id)) continue;
    const tested = (await store.listEdges({ kind: "proves", dst: c.id })).length > 0;
    summary.push(`${c.id} is ${tested ? "not proven: a test naming it is red or has not run" : "not proven: no test names it"}`);
  }
  for (const [line, status] of await sourceStatus(store, requiredChecks, now)) {
    if (status === "met" || status === "replaced") continue;
    if (status === "unmet") {
      const serving = (await store.listEdges({ kind: "serves", dst: line })).map((e) => e.src).filter((c) => !replaced.has(c) && !proven.has(c));
      if (serving.length > 0 && serving.every((c) => allow.has(c))) continue;
    }
    summary.push(`${line} is ${status}`);
  }
  const waived: string[] = [];
  for (const [m, status] of await mandateStatus(store, now, o.waived)) {
    if (status === "unmet" || status === "unserved") summary.push(`${m} is ${status}`);
    const w = status === "waived" ? o.waived?.get(m) : undefined;
    if (w) waived.push(`${m} is waived until ${w.expires} by ${w.approvedBy}: ${w.reason}`);
  }
  return { green: summary.length === 0, summary, ...(waived.length > 0 ? { waived } : {}) };
}
