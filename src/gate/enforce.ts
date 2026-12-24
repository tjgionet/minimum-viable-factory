// ER-002's dependency check (J-305): every dependency change recorded for a job was verified. J-162 (kit 0.20.0):
// the per-job enforcement of inherited requirements that lived here is gone; nothing holds another, and each
// requirement is checked as itself on the product's main (J-137, src/enterprise/mandates.ts).
import type { GraphStore } from "../store/graph-store.ts";

export interface RequirementResult {
  passed: boolean;
  detail: string;
}

/** ER-002: every dependency change recorded for the job was verified (J-305). */
export async function dependenciesVerified(store: GraphStore, jobId: string): Promise<RequirementResult> {
  const unverified = (await store.listDependencyChanges()).filter((c) => c.jobId === jobId && !c.verified);
  return unverified.length === 0
    ? { passed: true, detail: "every dependency change was verified" }
    : { passed: false, detail: `unverified: ${unverified.map((c) => `${c.package}@${c.version}`).join(", ")}` };
}
