// J-268 (ADR-0021): a project's recent conversations, so the owner opens one without its ID. They are one item for each project
// in the drafts table, a field for each conversation: front may read and write items there, and not list them. Tests: tests/J-268.
import type { Draft } from "./chat.ts";

export interface Recent { id: string; title: string; /** When it was last used. */ at: string }
export interface RecentStore { /** The newest, the last used first. */ list(project: string): Promise<Recent[]>; note(project: string, r: Recent): Promise<void> }

const SHOWN = 20, FIELD = /^c_([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/;

/** What a conversation is called: its outcome's title, or else its first words. */
export function titleOf(draft: Pick<Draft, "content" | "conversation">): string {
  const said = /^#\s+(.*\S)\s*$/m.exec(draft.content ?? "")?.[1] ?? draft.conversation.find((t) => t.role === "user")?.text.replace(/\s+/g, " ").trim() ?? "";
  return said === "" ? "A conversation" : said.length > 60 ? `${said.slice(0, 60)}…` : said;
}

export function recentConversations(o: { ddb: any; db: { send(command: unknown): Promise<any> }; table: string }): RecentStore {
  const key = (project: string) => ({ TableName: o.table, Key: { id: { S: `recent#${project.toLowerCase()}` } } });
  return {
    async list(project) {
      const item = (await o.db.send(new o.ddb.GetItemCommand({ ...key(project), ConsistentRead: true }))).Item ?? {};
      return Object.entries(item as Record<string, { S?: unknown }>).flatMap(([field, v]): Recent[] => {
        const id = FIELD.exec(field)?.[1];
        if (id === undefined || typeof v.S !== "string") return [];
        try { const { title, at } = JSON.parse(v.S) as Record<string, unknown>; return typeof title === "string" && typeof at === "string" ? [{ id, title, at }] : []; } catch { return []; }
      }).sort((a, b) => b.at.localeCompare(a.at)).slice(0, SHOWN);
    },
    // One field in one write, so two conversations noted at once are both kept.
    async note(project, r) {
      await o.db.send(new o.ddb.UpdateItemCommand({ ...key(project), UpdateExpression: "SET #c = :c", ExpressionAttributeNames: { "#c": `c_${r.id}` }, ExpressionAttributeValues: { ":c": { S: JSON.stringify({ title: r.title, at: r.at }) } } }));
    },
  };
}
