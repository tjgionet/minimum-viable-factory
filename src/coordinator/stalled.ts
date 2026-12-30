// J-193 (ADR-0053): a step the factory has paid for again and again with nothing to show. It is not started again by the
// factory: the owner is told, and starts it by hand once it is mended. Computed from the records. Tests: tests/J-193.
import type { GraphStore } from "../store/graph-store.ts";
import { CLASH } from "../store/held-tests.ts";
import { UNTOLD_FAULT } from "../store/variant-searches.ts";
import { runRole } from "../store/run-id.ts";

export type StepKind = "plan" | "review" | "revise" | "build" | "search";
/** The agents each step pays for. */
export const ROLES: Readonly<Record<StepKind, readonly string[]>> = { plan: ["product-owner"], review: ["reviewer"], revise: ["reviser"], build: ["tests", "implementation"], search: ["searcher"] };
/** What a step leaves when it did something, a refused attempt included: those have a limit of their own (ADR-0050). */
const DONE: ReadonlySet<string> = new Set(["agent-work", "review", "refused-attempt", "send-back", "challenge-dismissal", "challenge-resolution", "challenge-for-owner", "test-change", "variant-search", UNTOLD_FAULT, CLASH]);
export const STALL_RUNS = 3;

export interface Stalled { step: StepKind; runs: string[] }

export async function stalledSteps(store: GraphStore): Promise<Stalled[]> {
  let last = "";
  for (const n of await store.listNodes({ graph: "exploration" })) {
    const at = n.payload?.["at"];
    if (DONE.has(n.kind) && typeof at === "string" && at > last) last = at;
  }
  const since = (await store.listRuns()).filter((r) => r.cap !== "budget" && r.startedAt.toISOString() > last);
  return (Object.keys(ROLES) as StepKind[]).map((step) => ({ step, runs: since.filter((r) => ROLES[step].includes(runRole(r.runId) ?? "")).map((r) => r.runId) }))
    .filter((s) => s.runs.length >= STALL_RUNS);
}
