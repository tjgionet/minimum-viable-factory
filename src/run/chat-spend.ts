// J-181, J-194 (ADR-0051): what a project's month has spent, or set aside for a call under way, by the console's chat and
// by the paid runs: one item per project and month, in a table they share. micros is all of it; runs is the runs' part.
// Amounts are whole millionths of a dollar, so adding never rounds. It reads no file, so the console can carry it.
// Tests: tests/J-181, tests/J-194.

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

/** One conditional write: adds usd to the month if its total then stays within limitUsd. Undefined if it never could. */
export function reserveWrite(o: { table: string; project: string; month: string; usd: number; limitUsd: number; by: "chat" | "run" }) {
  const micros = toMicros(o.usd);
  const room = Math.floor(Math.round(o.limitUsd * 1e9) / 1e3) - micros;
  if (room < 0) return undefined;
  return {
    TableName: o.table, Key: { id: { S: monthKey(o.project, o.month) } },
    UpdateExpression: o.by === "run" ? "ADD #micros :usd, #runs :usd" : "ADD #micros :usd", ConditionExpression: "attribute_not_exists(#micros) OR #micros <= :room",
    ExpressionAttributeNames: { "#micros": "micros", ...(o.by === "run" ? { "#runs": "runs" } : {}) },
    ExpressionAttributeValues: { ":usd": { N: String(micros) }, ":room": { N: String(room) } },
  };
}

/** Once a call's cost is known: the difference from what was set aside. Undefined if there is none. Never less than was spent. */
export function settleWrite(o: { table: string; project: string; month: string; heldUsd: number; spentUsd: number; by: "chat" | "run" }) {
  const micros = toMicros(o.spentUsd) - toMicros(o.heldUsd);
  if (micros === 0) return undefined;
  return {
    TableName: o.table, Key: { id: { S: monthKey(o.project, o.month) } },
    UpdateExpression: o.by === "run" ? "ADD #micros :usd, #runs :usd" : "ADD #micros :usd",
    ExpressionAttributeNames: { "#micros": "micros", ...(o.by === "run" ? { "#runs": "runs" } : {}) },
    ExpressionAttributeValues: { ":usd": { N: String(micros) } },
  };
}
