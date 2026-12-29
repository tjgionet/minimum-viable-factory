// J-232 (ADR-0042, ADR-0049): the new rules of a project that would take the place of earlier ones and wait for the owner's yes.
// The console asks, and the gate looks again before it records one: `id` changes when a word of either rule does. Asked only
// once the plan is settled: its job has been reviewed and no challenge on it is open. Tests: tests/J-232.
import { createHash } from "node:crypto";
import { CRITERION_NODE } from "../build-job/product-store.ts";
import { REVIEW_RECORD } from "../reviewer/rounds.ts";
import { isChallenged } from "../store/challenges.ts";
import type { GraphStore } from "../store/graph-store.ts";
import { pendingReplacements } from "./criteria.ts";

export interface OpenReplacement { by: string; text: string; replaces: { id: string; text: string }[]; id: string }

export async function openReplacements(store: GraphStore): Promise<OpenReplacement[]> {
  const pending = await pendingReplacements(store as never, CRITERION_NODE);
  const reviewed = new Set((await store.listNodes({ graph: "exploration", kind: REVIEW_RECORD })).flatMap((n) => (Array.isArray(n.payload?.["jobs"]) ? (n.payload["jobs"] as unknown[]).map(String) : [])));
  const text = async (id: string) => String((await store.getNode(id))?.payload?.["text"] ?? "");
  const out: OpenReplacement[] = [];
  for (const by of [...new Set(pending.map((p) => p.by))]) {
    const job = by.split("#")[0]!;
    if (!reviewed.has(job) || await isChallenged(store, job)) continue;
    const replaces = await Promise.all(pending.filter((p) => p.by === by).map(async (p) => ({ id: p.replaces, text: await text(p.replaces) })));
    const now = await text(by);
    out.push({ by, text: now, replaces, id: createHash("sha256").update(JSON.stringify(["replacement", by, now, replaces.map((r) => [r.id, r.text])])).digest("hex").slice(0, 32) });
  }
  return out;
}
