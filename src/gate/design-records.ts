// J-109 (ADR-0026): the gate records the design reviewer's reviews, and the owner's dismissals of design findings, in
// a product's records, through src/gate/product-records.ts like every records write: never into this factory, only
// with a token limited to the product, as one compare-and-swap commit. It checks each review again against the
// records: its job must be a design review target now, with that same run. Anything else refuses the whole patch,
// and nothing is written. Tests: tests/J-109/design-records-gate.test.ts.
import type { GateAppOptions } from "./product-writer.ts";
import { productRecords, RecordsRefusal } from "./product-records.ts";
import { PRODUCT_CHECKS } from "../build-job/product-jobs.ts";
import { designReviewTargets, dismissDesignFinding, mergeDesignFindings, mergeExactDuplicates, recordDesignReview } from "../store/design-findings.ts";
import type { MergePatch } from "../reviewer/merge-patch.ts";
import type { DesignReviewPatch } from "../reviewer/design-patch.ts";

export const DESIGN_RECORD_REFUSALS = { badRequest: "bad_request", notATarget: "not_a_target" } as const;
type Refused = { ok: false; reason: string; detail: string };
const refused = (reason: string, detail: string): Refused => ({ ok: false, reason, detail });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MAX_REASON = 1000;

export function designRecords(o: GateAppOptions) {
  const records = productRecords(o);

  async function record(patch: DesignReviewPatch): Promise<{ ok: true; findings: string[]; commit?: string } | Refused> {
    const jobs = patch.reviews.map((r) => r.job);
    if (new Set(jobs).size !== jobs.length) return refused(DESIGN_RECORD_REFUSALS.badRequest, "a job is reviewed twice in one patch");
    try {
      const ctx = await records.open(patch.repository);
      const appended = await records.append(ctx, `design review of ${jobs.join(", ")} for ${patch.outcome}`, async (store) => {
        const targets = await designReviewTargets(store, ctx.jobs.map((j) => j.id), PRODUCT_CHECKS, o.now());
        for (const r of patch.reviews) {
          if (!targets.some((t) => t.job === r.job && t.runLink === r.runLink)) {
            return refused(DESIGN_RECORD_REFUSALS.notATarget, `${r.job} is not due a design review with ${r.runLink}: unproven, not its latest run, or already read`);
          }
        }
        const ids: string[] = [];
        for (const r of patch.reviews) {
          try {
            ids.push(...await recordDesignReview(store, { job: r.job, runLink: r.runLink, findings: r.findings, at: o.now(), ...(r.viewed ? { viewed: r.viewed } : {}), ...(r.used ? { used: r.used } : {}) }));
          } catch (e) {
            // Thrown, not returned: nothing of this patch is committed.
            throw new RecordsRefusal(DESIGN_RECORD_REFUSALS.badRequest, `${r.job}: ${(e as Error).message}`);
          }
        }
        return { ok: true as const, findings: ids };
      });
      if (!appended.result.ok) return appended.result;
      return { ok: true, findings: appended.result.findings, ...(appended.commit ? { commit: appended.commit } : {}) };
    } catch (e) {
      if (e instanceof RecordsRefusal) return refused(e.reason, e.message);
      throw e;
    }
  }

  /** The owner dismisses one open design finding. `by` is the GitHub user who started the gate's workflow. */
  async function dismiss(d: { repository: string; finding: string; by: string; reason: string }): Promise<{ ok: true; commit?: string } | Refused> {
    if (!UUID.test(d.finding)) return refused(DESIGN_RECORD_REFUSALS.badRequest, `${JSON.stringify(d.finding)} is not a design finding's ID`);
    if (d.reason.length > MAX_REASON || /[\u0000-\u0008\u000b-\u001f\u007f]/.test(d.reason)) {
      return refused(DESIGN_RECORD_REFUSALS.badRequest, `a reason is plain text of at most ${MAX_REASON} characters`);
    }
    const owner = o.factoryRepository.split("/")[0] ?? "";
    try {
      const ctx = await records.open(d.repository);
      const appended = await records.append(ctx, `dismissal of design finding ${d.finding} by ${d.by}`,
        (store) => dismissDesignFinding(store, d.finding, { by: d.by, reason: d.reason, at: o.now() }, { owner }));
      if (!appended.result.ok) return appended.result;
      return { ok: true, ...(appended.commit ? { commit: appended.commit } : {}) };
    } catch (e) {
      if (e instanceof RecordsRefusal) return refused(e.reason, e.message);
      throw e;
    }
  }

  /**
   * J-110 (ADR-0030): in one records commit, code's exact merge, then the reporter's groups, checked again. A bad group
   * refuses the whole merge, and nothing is written.
   */
  async function merge(patch: MergePatch): Promise<{ ok: true; exact: { kept: string; merged: string[] }[]; reporter: { kept: string; merged: string[] }[]; commit?: string } | Refused> {
    try {
      const ctx = await records.open(patch.repository);
      const appended = await records.append(ctx, `merge of ${patch.repository}'s design findings`, async (store) => {
        const exact = await mergeExactDuplicates(store, o.now());
        const r = await mergeDesignFindings(store, patch.groups, o.now());
        // Thrown, not returned: the exact merge above is not committed either.
        if (!r.ok) throw new RecordsRefusal(r.reason, r.detail);
        return { ok: true as const, exact, reporter: r.merges };
      });
      return { ok: true, exact: appended.result.exact, reporter: appended.result.reporter, ...(appended.commit ? { commit: appended.commit } : {}) };
    } catch (e) {
      if (e instanceof RecordsRefusal) return refused(e.reason, e.message);
      throw e;
    }
  }

  return { record, dismiss, merge };
}
