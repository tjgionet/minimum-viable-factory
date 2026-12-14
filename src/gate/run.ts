// The gate's decision for one patch (PRD-002; ADR-0004, ADR-0005): refuse it if it adds a secret (ER-001), apply it
// under the role's path lock (J-203),
// run the required checks and record their evidence (J-202), then ask the proof query (J-201). The patch may be
// merged only if the job is proven. No model output, report, or status field takes part.
import { randomUUID } from "node:crypto";
import type { CheckType, Evidence, GraphStore } from "../store/graph-store.ts";
import { findSecrets } from "../enterprise/secrets.ts";
import { provenJobIds } from "../proof/proven.ts";
import { applyPatch, type PatchRole } from "./patch.ts";
import { validate, type GateContext, type RequiredCheck, type ReviewInput, type WorkerResult } from "./validate.ts";

export interface GateJobInput {
  jobId: string;
  role: PatchRole;
  patch: string;
  checks: readonly RequiredCheck[];
  requiredChecks: readonly CheckType[];
  worker?: WorkerResult;
  review?: ReviewInput;
}

export interface GateDecision {
  /** The patch passed the path lock and applied cleanly. */
  applied: boolean;
  /** The proof query says the job is proven after this patch's checks. */
  proven: boolean;
  /** The gate may merge: applied and proven. */
  merge: boolean;
  refused: string[];
  evidence: Evidence[];
}

export async function gateJob(store: GraphStore, input: GateJobInput, ctx: GateContext): Promise<GateDecision> {
  // ER-001: a patch that adds a secret is refused before anything is applied, and recorded without the secret.
  const secrets = findSecrets(input.patch);
  if (secrets.length > 0) {
    await store.addNode({
      id: randomUUID(), graph: "exploration", kind: "finding",
      title: `Refused patch for ${input.jobId}: it adds a secret (ER-001)`,
      payload: { requirementId: "ER-001", jobId: input.jobId, secrets: secrets.map((s) => ({ file: s.file, line: s.line, kind: s.kind })) },
    });
    return { applied: false, proven: false, merge: false, refused: [...new Set(secrets.map((s) => s.file))], evidence: [] };
  }

  const patch = await applyPatch(store, { jobId: input.jobId, role: input.role, patch: input.patch }, { cwd: ctx.cwd });
  if (!patch.applied) return { applied: false, proven: false, merge: false, refused: patch.refused, evidence: [] };

  const evidence = await validate(store, {
    checks: input.checks,
    ...(input.worker ? { worker: input.worker } : {}),
    ...(input.review ? { review: input.review } : {}),
  }, ctx);
  const now = (ctx.now ?? (() => new Date()))();
  const proven = (await provenJobIds(store, input.requiredChecks, now)).includes(input.jobId);
  return { applied: true, proven, merge: proven, refused: [], evidence };
}
