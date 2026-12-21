// J-115 (ADR-0033; kit E9 interim): the gate records each implementation it refuses for the agent's own work in the
// product's records, through src/gate/product-records.ts like every records write: only with a token limited to the
// product, as one compare-and-swap commit. Three of them, since the owner last sent the job back, escalate it
// (src/store/attempts.ts). Tests: tests/J-115/attempt-records-gate.test.ts.
import type { GateAppOptions } from "./product-writer.ts";
import { productRecords, RecordsRefusal } from "./product-records.ts";
import { COUNTED_REFUSALS, recordRefusedAttempt } from "../store/attempts.ts";

export const ATTEMPT_RECORD_REFUSALS = { badRequest: "bad_request" } as const;
type Refused = { ok: false; reason: string; detail: string };
const refused = (reason: string, detail: string): Refused => ({ ok: false, reason, detail });
const JOB_ID = /^J-[0-9]{1,6}$/;
const MAX_DETAIL = 1000;

export function attemptRecords(o: GateAppOptions) {
  const records = productRecords(o);

  async function refusedAttempt(d: { repository: string; job: string; reason: string; detail: string; pr?: string }): Promise<{ ok: true; commit?: string } | Refused> {
    if (!JOB_ID.test(d.job)) return refused(ATTEMPT_RECORD_REFUSALS.badRequest, `${JSON.stringify(d.job)} is not a job ID`);
    if (!COUNTED_REFUSALS.includes(d.reason)) return refused(ATTEMPT_RECORD_REFUSALS.badRequest, `${d.reason} is not a refusal of the agent's work`);
    if (d.detail.length > MAX_DETAIL || /[\u0000-\u001f\u007f]/.test(d.detail)) {
      return refused(ATTEMPT_RECORD_REFUSALS.badRequest, `a detail is one line of at most ${MAX_DETAIL} characters`);
    }
    try {
      const ctx = await records.open(d.repository);
      const appended = await records.append(ctx, `refused attempt at ${d.job}`, async (store) => {
        try {
          await recordRefusedAttempt(store, { job: d.job, reason: d.reason, detail: d.detail, ...(d.pr !== undefined ? { pr: d.pr } : {}), at: o.now() });
        } catch (e) {
          // Thrown, not returned: nothing is committed.
          throw new RecordsRefusal(ATTEMPT_RECORD_REFUSALS.badRequest, (e as Error).message);
        }
        return { ok: true as const };
      });
      return { ok: true, ...(appended.commit ? { commit: appended.commit } : {}) };
    } catch (e) {
      if (e instanceof RecordsRefusal) return refused(e.reason, e.message);
      throw e;
    }
  }

  return { refused: refusedAttempt };
}
