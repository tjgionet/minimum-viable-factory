// J-142 (ADR-0045 point 7): the proof check's verdict, from the whole tree; the CI's checks say whether tests pass, this
// says whether every criterion has a test and every test naming it passes. Tests: tests/J-142.
import type { CheckType, GraphStore } from "../store/graph-store.ts";
import { replacedCriteria } from "../planning/criteria.ts";
import { heldCriteria, mandateStatus, provenCriterionIds, sourceStatus } from "./tree.ts";

export interface ProofVerdict { green: boolean; summary: string[] }

/** Green only when every line is met or replaced, every live criterion proven, and no mandate unmet or unserved. */
export async function proofVerdict(store: GraphStore, requiredChecks: readonly CheckType[], now: Date,
  o: { allowRed?: ReadonlySet<string> } = {}): Promise<ProofVerdict> {
  const allow = o.allowRed ?? new Set<string>();
  const summary: string[] = [];
  const proven = new Set(await provenCriterionIds(store, requiredChecks, now));
  const replaced = await replacedCriteria(store as never);
  const held = await heldCriteria(store);
  for (const c of await store.listNodes({ graph: "prd", kind: "criterion" })) {
    if (replaced.has(c.id) || proven.has(c.id) || allow.has(c.id)) continue;
    const holds = held.get(c.id);
    if (holds) {
      // J-150: say which held mandates are not yet proven.
      const open = [...holds].filter(([, cs]) => cs.length === 0 || cs.some((x) => !proven.has(x))).map(([m]) => m);
      summary.push(`${c.id} is not proven: ${open.join(", ")} ${open.length === 1 ? "is" : "are"} not all proven`);
      continue;
    }
    const tested = (await store.listEdges({ kind: "proves", dst: c.id })).length > 0;
    summary.push(`${c.id} is ${tested ? "not proven: a test naming it is red, or a mandate it inherits is unmet" : "not proven: no test names it"}`);
  }
  for (const [line, status] of await sourceStatus(store, requiredChecks, now)) {
    if (status === "met" || status === "replaced") continue;
    if (status === "unmet") {
      const serving = (await store.listEdges({ kind: "serves", dst: line })).map((e) => e.src).filter((c) => !replaced.has(c) && !proven.has(c));
      if (serving.length > 0 && serving.every((c) => allow.has(c))) continue;
    }
    summary.push(`${line} is ${status}`);
  }
  for (const [m, status] of await mandateStatus(store, now)) if (status === "unmet" || status === "unserved") summary.push(`${m} is ${status}`);
  return { green: summary.length === 0, summary };
}
