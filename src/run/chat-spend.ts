// J-181 (ADR-0048 point 5): what the console's chat has spent of a project's month, kept outside the project's public
// records: one item per project and month, in a table only the console writes. Amounts are whole millionths of a dollar,
// so adding never rounds. It reads no file, so the console can carry it. Tests: tests/J-181.

export const CHAT_SPEND_TABLE = "factory-chat-spend";
export const monthKey = (product: string, month: string) => `${product.toLowerCase()}#${month}`;
/** Rounded up: what is counted is never less than what was spent. */
export const toMicros = (usd: number) => Math.ceil(Math.round(usd * 1e9) / 1e3);

/** The dollars in the table's item, as the AWS SDK and the AWS CLI both give it; none is $0. Anything else is unreadable. */
export function chatUsdOf(item: unknown): number {
  if (item === undefined || item === null) return 0;
  const n = Number((item as { micros?: { N?: unknown } }).micros?.N);
  if (!Number.isSafeInteger(n) || n < 0) throw new Error("the chat's spending is not an amount");
  return n / 1e6;
}

/** The workflows that spend a project's money, and how many of their jobs may each cost a run's whole cap (ADR-0012). */
export const PAID_WORKFLOWS: Readonly<Record<string, number>> = Object.freeze({
  ".github/workflows/build-job.yml": 2, ".github/workflows/design-review.yml": 2, ".github/workflows/product-owner.yml": 1,
  ".github/workflows/product-owner-revise.yml": 1, ".github/workflows/reviewer.yml": 1,
});
/** A finished run's record can take this long to show where the console reads it. */
const RECORD_SHOWS_AFTER_MS = 10 * 60_000;

/** The most the paid runs may cost whose records do not show yet: those not finished, or finished moments ago. */
export function unrecordedRunsUsd(workflowRuns: unknown, capUsd: number, now: Date): number {
  if (!Array.isArray(workflowRuns)) throw new Error("GitHub's list of runs is not a list");
  let jobs = 0;
  for (const r of workflowRuns as { path?: unknown; status?: unknown; updated_at?: unknown }[]) {
    const paid = PAID_WORKFLOWS[String(r?.path ?? "").split("@")[0]!];
    if (paid === undefined) continue;
    const ended = r.status === "completed" ? Date.parse(String(r.updated_at)) : NaN;
    if (!(now.getTime() - ended > RECORD_SHOWS_AFTER_MS)) jobs += paid;
  }
  return jobs * capUsd;
}
