// J-193, J-224, J-242 (ADR-0053, ADR-0056): what stops every job of a project at once, and waits for the owner. The next step, the
// console and the operator each ask it here, so they never say different things. Tests: tests/J-193, tests/J-224, tests/J-242.
import { oneTestFindings } from "../proof/one-test.ts";
import { PRODUCT_CHECKS } from "../build-job/product-store.ts";
import { deliveredJobIds } from "../store/deliveries.ts";
import type { GraphStore } from "../store/graph-store.ts";
import { frontierJobs } from "./frontier.ts";

export interface Blocked { /** The job whose tests wait on main for its code, if that is why. */ job?: string; why: string }

/** ready: the frontier, if the caller has it already. */
export async function mainBlocked(p: { store: GraphStore; tested(job: string): Promise<boolean>; now: Date }, ready?: readonly string[]): Promise<Blocked | undefined> {
  const free = ready ?? await frontierJobs(p.store, PRODUCT_CHECKS, p.now);
  // Tests that are on main before their code fail there, and fail every other job's code with them. So a job left like that
  // waits for the owner with all the rest, and no other job's attempts are spent on it.
  const delivered = new Set(await deliveredJobIds(p.store, PRODUCT_CHECKS));
  for (const j of await p.store.listNodes({ graph: "prd", kind: "job" })) {
    if (j.payload?.["history"] === true || delivered.has(j.id) || free.includes(j.id) || !(await p.tested(j.id))) continue;
    return { job: j.id, why: `${j.id} has its tests on main and no code, and waits for the owner; nothing else can pass until it is built` };
  }
  // J-224: the gate merges no code while a criterion has two tests, and no code can mend that. Pong paid for three builds so.
  const twice = free.length > 0 ? await oneTestFindings(p.store) : [];
  return twice.length === 0 ? undefined : { why: `no code can merge until the tests are mended, which waits for the owner: ${twice.join("; ").slice(0, 600)}` };
}
