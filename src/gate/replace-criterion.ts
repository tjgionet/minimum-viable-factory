// J-127 (ADR-0042): the owner's yes to a replacement a PRD states records a "supersedes" link from the new criterion to
// the one it replaces. Only a replacement still pending can be confirmed, and only by the owner.
import type { GraphStore } from "../store/graph-store.ts";
import { pendingReplacements, SUPERSEDES } from "../planning/criteria.ts";
import { CRITERION_NODE } from "../build-job/product-jobs.ts";

export async function confirmReplacement(store: GraphStore, r: { by: string; replaces: string; actor: string; owner: string }):
  Promise<{ ok: true } | { ok: false; detail: string }> {
  if (r.owner.trim() === "" || r.actor.trim().toLowerCase() !== r.owner.trim().toLowerCase()) return { ok: false, detail: "only the owner confirms a replacement" };
  const pending = await pendingReplacements(store as never, CRITERION_NODE);
  if (!pending.some((p) => p.by === r.by && p.replaces === r.replaces)) return { ok: false, detail: `no PRD states that ${r.by} replaces ${r.replaces}, or it is already confirmed` };
  await store.addEdge({ src: r.by, dst: r.replaces, kind: SUPERSEDES });
  return { ok: true };
}
