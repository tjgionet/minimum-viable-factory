// J-111 (ADR-0032; kit E10, an escaped defect): a regression finding in a product's records. The gate records one
// when a run on main leaves a once-proven job unproven, naming the commit, the run and the failing test files, and
// closes it (status "superseded") when a later run proves the job again. It has no "challenges" edge: the failing
// evidence already unproves the job, and a challenge would keep it unproven after the fix.
// Tests: tests/J-111/record-main.test.ts.
import type { GraphNode, GraphStore } from "./graph-store.ts";

export const REGRESSION_FINDING = "regression-finding";

/** The open regression findings, oldest first. */
export async function openRegressions(store: GraphStore): Promise<GraphNode[]> {
  return (await store.listNodes({ graph: "exploration", kind: REGRESSION_FINDING })).filter((n) => n.status === "open");
}
