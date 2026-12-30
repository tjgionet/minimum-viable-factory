// J-181, J-194 (ADR-0051): what a project's month has spent, or set aside for a call under way, by the console's chat and
// by the paid runs: one item per project and month, in a table they share. micros is all of it; runs is the runs' part.
// Amounts are whole millionths of a dollar, so adding never rounds. It reads no file, so the console can carry it.
// Tests: tests/J-181, tests/J-194, tests/J-252.

export const CHAT_SPEND_TABLE = "factory-chat-spend";
export const monthKey = (product: string, month: string) => `${product.toLowerCase()}#${month}`;
/** Rounded up: what is counted is never less than what was spent. */
export const toMicros = (usd: number) => Math.ceil(Math.round(usd * 1e9) / 1e3);

/** The dollars in the table's item, as the AWS SDK and the AWS CLI both give it; none is $0. Anything else is unreadable. */
export function spentUsdOf(item: unknown, part: "micros" | "runs" = "micros"): number {
  if (item === undefined || item === null) return 0;
  const field = (item as Record<string, { N?: unknown } | undefined>)[part];
  if (part === "runs" && field === undefined) return 0; // only the chat has spent
  const n = Number(field?.N);
  if (!Number.isSafeInteger(n) || n < 0) throw new Error("the month's spending is not an amount");
  return n / 1e6;
}

/** J-252: what the calls under way of one run have set aside, kept beside the month's total so that its other jobs can tell. */
export const heldField = (run: string) => `held_${run}`;
export function heldUsdOf(item: unknown, run: string): number {
  const n = Number((item as Record<string, { N?: unknown } | undefined> | undefined)?.[heldField(run)]?.N ?? 0);
  return Number.isSafeInteger(n) && n > 0 ? n / 1e6 : 0;
}

/** One conditional write: adds usd to the month if its total then stays within limitUsd. Undefined if it never could. run: the run it is held by (J-252). */
export function reserveWrite(o: { table: string; project: string; month: string; usd: number; limitUsd: number; by: "chat" | "run"; run?: string | undefined }) {
  const micros = toMicros(o.usd);
  const room = Math.floor(Math.round(o.limitUsd * 1e9) / 1e3) - micros;
  if (room < 0) return undefined;
  return {
    TableName: o.table, Key: { id: { S: monthKey(o.project, o.month) } },
    UpdateExpression: `ADD #micros :usd${o.by === "run" ? ", #runs :usd" : ""}${o.run === undefined ? "" : ", #held :usd"}`, ConditionExpression: "attribute_not_exists(#micros) OR #micros <= :room",
    ExpressionAttributeNames: { "#micros": "micros", ...(o.by === "run" ? { "#runs": "runs" } : {}), ...(o.run === undefined ? {} : { "#held": heldField(o.run) }) },
    ExpressionAttributeValues: { ":usd": { N: String(micros) }, ":room": { N: String(room) } },
  };
}

/**
 * Once a call has ended: the difference between its cost and what was set aside, and, for a run's, that it holds nothing more.
 * spentUsd undefined: not known, so all of it stays counted. Undefined if there is nothing to write. Never less than was spent.
 */
export function settleWrite(o: { table: string; project: string; month: string; heldUsd: number; spentUsd: number | undefined; by: "chat" | "run"; run?: string | undefined }) {
  const held = toMicros(o.heldUsd), micros = o.spentUsd === undefined ? 0 : toMicros(o.spentUsd) - held;
  if (micros === 0 && o.run === undefined) return undefined;
  return {
    TableName: o.table, Key: { id: { S: monthKey(o.project, o.month) } },
    UpdateExpression: `ADD #micros :usd${o.by === "run" ? ", #runs :usd" : ""}${o.run === undefined ? "" : ", #held :back"}`,
    ExpressionAttributeNames: { "#micros": "micros", ...(o.by === "run" ? { "#runs": "runs" } : {}), ...(o.run === undefined ? {} : { "#held": heldField(o.run) }) },
    ExpressionAttributeValues: { ":usd": { N: String(micros) }, ...(o.run === undefined ? {} : { ":back": { N: String(-held) } }) },
  };
}
