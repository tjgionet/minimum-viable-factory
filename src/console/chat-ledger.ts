// J-181: the chat's ledger over DynamoDB, with the AWS SDK the Lambda runtime provides. Tests: tests/J-181.
import { monthKey, reserveWrite, settleWrite, spentUsdOf } from "../run/chat-spend.ts";
import type { ChatLedger } from "./chat-budget.ts";

export function chatLedger(o: { ddb: any; db: { send(command: unknown): Promise<any> }; table: string }): ChatLedger {
  const key = (project: string, month: string) => ({ TableName: o.table, Key: { id: { S: monthKey(project, month) } } });
  return {
    async spent(project, month) {
      return spentUsdOf((await o.db.send(new o.ddb.GetItemCommand({ ...key(project, month), ConsistentRead: true }))).Item);
    },
    async byRuns(project, month) {
      return spentUsdOf((await o.db.send(new o.ddb.GetItemCommand({ ...key(project, month), ConsistentRead: true }))).Item, "runs");
    },
    async reserve(project, month, usd, limitUsd) {
      const write = reserveWrite({ table: o.table, project, month, usd, limitUsd, by: "chat" });
      if (write === undefined) return false;
      try {
        await o.db.send(new o.ddb.UpdateItemCommand(write));
        return true;
      } catch (e) {
        if ((e as { name?: unknown } | null)?.name === "ConditionalCheckFailedException") return false;
        throw e;
      }
    },
    async settle(project, month, heldUsd, spentUsd) {
      const write = settleWrite({ table: o.table, project, month, heldUsd, spentUsd, by: "chat" });
      if (write !== undefined) await o.db.send(new o.ddb.UpdateItemCommand(write));
    },
  };
}
