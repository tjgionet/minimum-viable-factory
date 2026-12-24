// J-102: the gate applies a product patch and merges it once its checks pass (ADR-0022, ADR-0023, ADR-0004).
// Also used for a job's tests and implementation patches (src/gate/job-writer.ts). One pull request per patch. While checks run it waits, up to a number of attempts; a refusal stops it at once.
// Tests: tests/J-102/product-owner-workflow.test.ts.
import type { ProductPatch } from "../product-owner/product-owner.ts";
import type { MergeResult } from "./product-writer.ts";

export interface GateWriter<P = ProductPatch> {
  apply(patch: P): Promise<string>;
  merge(prUrl: string, patch: P): Promise<MergeResult<string>>;
}

export type ApplyResult =
  | { status: "merged"; pr: string; sha: string }
  | { status: "pending"; pr: string; detail: string }
  | { status: "refused"; reason?: string; detail: string; pr?: string };

export async function applyAndMerge<P = ProductPatch>(o: {
  writer: GateWriter<P>; patch: P; sleep(ms: number): Promise<void>; attempts: number; pollMs: number;
  /**
   * J-153: called once the pull request is open, before the first merge attempt (the gate posts `proof` here). It may
   * refuse the merge, with a reason that is not the agent's fault; if it throws, nothing is merged: the pull request is
   * left pending.
   */
  opened?(prUrl: string): Promise<void | { refused: string; detail: string }>;
}): Promise<ApplyResult> {
  let pr: string;
  try {
    pr = await o.writer.apply(o.patch);
  } catch (e) {
    // A writer's refusal carries its reason code; keep it, so a refused attempt can be counted (J-115).
    const reason = (e as { reason?: unknown } | null)?.reason;
    return { status: "refused", ...(typeof reason === "string" ? { reason } : {}), detail: e instanceof Error ? e.message : String(e) };
  }
  let last = "";
  if (o.opened) {
    let said: void | { refused: string; detail: string };
    try {
      said = await o.opened(pr);
    } catch (e) {
      return { status: "pending", pr, detail: `not merged: posting proof failed: ${e instanceof Error ? e.message : String(e)}` };
    }
    if (said) return { status: "refused", reason: said.refused, detail: said.detail, pr };
  }
  for (let i = 0; i < o.attempts; i++) {
    if (i > 0) await o.sleep(o.pollMs);
    const m = await o.writer.merge(pr, o.patch);
    if (m.status === "merged") return { status: "merged", pr, sha: m.sha };
    if (m.status === "refused") return { status: "refused", reason: m.reason, detail: m.detail, pr };
    last = m.detail;
  }
  return { status: "pending", pr, detail: last || "checks still running" };
}
