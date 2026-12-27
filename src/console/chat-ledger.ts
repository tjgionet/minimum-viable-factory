// J-181: the chat's ledger over DynamoDB, with the AWS SDK the Lambda runtime provides. Tests: tests/J-181.
import { chatUsdOf, monthKey, toMicros } from "../run/chat-spend.ts";
import type { ChatLedger } from "./chat-budget.ts";

export function chatLedger(o: { ddb: any; db: { send(command: unknown): Promise<any> }; table: string }): ChatLedger {
  const key = (project: string, month: string) => ({ TableName: o.table, Key: { id: { S: monthKey(project, month) } } });
  return {
    async spent(project, month) {
      return chatUsdOf((await o.db.send(new o.ddb.GetItemCommand({ ...key(project, month), ConsistentRead: true }))).Item);
    },
    async reserve(project, month, usd, limitUsd) {
      const micros = toMicros(usd);
      const room = Math.floor(Math.round(limitUsd * 1e9) / 1e3) - micros;
      if (room < 0) return false;
      try {
        await o.db.send(new o.ddb.UpdateItemCommand({
          ...key(project, month), UpdateExpression: "ADD #micros :usd", ConditionExpression: "attribute_not_exists(#micros) OR #micros <= :room",
          ExpressionAttributeNames: { "#micros": "micros" }, ExpressionAttributeValues: { ":usd": { N: String(micros) }, ":room": { N: String(room) } },
        }));
        return true;
      } catch (e) {
        if ((e as { name?: unknown } | null)?.name === "ConditionalCheckFailedException") return false;
        throw e;
      }
    },
    async giveBack(project, month, usd) {
      // Rounded down, as what is counted is rounded up.
      const micros = Math.floor(Math.round(usd * 1e9) / 1e3);
      if (micros <= 0) return;
      await o.db.send(new o.ddb.UpdateItemCommand({
        ...key(project, month), UpdateExpression: "ADD #micros :usd",
        ExpressionAttributeNames: { "#micros": "micros" }, ExpressionAttributeValues: { ":usd": { N: String(-micros) } },
      }));
    },
  };
}
