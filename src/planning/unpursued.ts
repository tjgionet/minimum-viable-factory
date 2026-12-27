// J-186 (ADR-0050 point 5; kit 0.21.0, unpursued_criteria): the criteria that are not proven and that no job in the
// product's graph pursues. A job that left graph.md is history and pursues nothing now. Reads only. Tests: tests/J-186.
import type { CheckType, GraphStore } from "../store/graph-store.ts";
import { mandateStatus, provenCriterionIds } from "../proof/tree.ts";
import { replacedCriteria } from "./criteria.ts";

export interface Unpursued { id: string; text: string; /** The unmet mandate it belongs to, for one that is not a product's own. */ mandate?: string }

export async function unpursuedCriteria(store: GraphStore, requiredChecks: readonly CheckType[], now: Date, waived: { has(mandate: string): boolean } = new Set<string>()): Promise<Unpursued[]> {
  const own = new Set(await provenCriterionIds(store, requiredChecks, now));
  const mandates = new Set(await provenCriterionIds(store, ["static"], now)); // as mandateStatus reads them
  const replaced = await replacedCriteria(store as never);
  const pursued = new Set((await store.listEdges({ kind: "pursues" })).map((e) => e.dst));
  const out: Unpursued[] = [];
  const text = (n: { title?: string; payload?: Record<string, unknown> }) => String(n.payload?.["text"] ?? n.title ?? "");
  for (const c of await store.listNodes({ graph: "prd", kind: "criterion" })) {
    if (c.status === "superseded" || replaced.has(c.id) || own.has(c.id) || pursued.has(c.id)) continue;
    out.push({ id: c.id, text: text(c) });
  }
  for (const [mandate, status] of await mandateStatus(store, now, waived)) {
    if (status !== "unmet") continue;
    for (const e of await store.listEdges({ kind: "serves", dst: mandate })) {
      const c = await store.getNode(e.src);
      if (c === undefined || c.status === "superseded" || mandates.has(c.id) || pursued.has(c.id)) continue;
      out.push({ id: c.id, text: text(c), mandate });
    }
  }
  return out;
}
