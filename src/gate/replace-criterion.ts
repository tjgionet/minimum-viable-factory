// J-127 (ADR-0042): the owner's yes to a replacement a PRD states records a "supersedes" link from the new criterion to
// the one it replaces. Only a replacement still pending can be confirmed, and only by the owner.
import type { GraphStore } from "../store/graph-store.ts";
import { pendingReplacements, SUPERSEDES } from "../planning/criteria.ts";
import { CRITERION_NODE } from "../build-job/product-jobs.ts";
import { parseReplacements } from "../console/answer.ts";
import { openReplacements } from "../planning/replacements.ts";
import { productRecords } from "./product-records.ts";
import type { GateAppOptions } from "./product-writer.ts";

export async function confirmReplacement(store: GraphStore, r: { by: string; replaces: string; actor: string; owner: string }):
  Promise<{ ok: true } | { ok: false; detail: string }> {
  if (r.owner.trim() === "" || r.actor.trim().toLowerCase() !== r.owner.trim().toLowerCase()) return { ok: false, detail: "only the owner confirms a replacement" };
  const pending = await pendingReplacements(store as never, CRITERION_NODE);
  if (!pending.some((p) => p.by === r.by && p.replaces === r.replaces)) return { ok: false, detail: `no PRD states that ${r.by} replaces ${r.replaces}, or it is already confirmed` };
  await store.addEdge({ src: r.by, dst: r.replaces, kind: SUPERSEDES });
  return { ok: true };
}

const LOOK_BACK_DAYS = 30;

/** J-232 (ADR-0049 point 5): records each yes the owner gave in the console (enterprise/replacements.json), while both rules still read as they did then. */
export async function applyReplacements(app: GateAppOptions, text: string | undefined, log: (line: string) => void, records: Pick<ReturnType<typeof productRecords>, "open" | "append"> = productRecords(app)): Promise<{ done: string[]; failed: string[] }> {
  const done: string[] = [], failed: string[] = [];
  const owner = app.factoryRepository.split("/")[0] ?? "";
  for (const y of text === undefined ? [] : parseReplacements(text)) {
    if (app.now().getTime() - Date.parse(y.on) > LOOK_BACK_DAYS * 86_400_000) continue;
    let outcome: string;
    try {
      const ctx = await records.open(y.product);
      const r = await records.append(ctx, `${y.by} replaces earlier criteria (owner)`, async (store) => {
        const asked = (await openReplacements(store)).find((o) => o.by === y.by && o.id === y.waiting);
        if (asked === undefined) return "nothing-to-do";
        for (const old of asked.replaces) {
          const c = await confirmReplacement(store, { by: y.by, replaces: old.id, actor: owner, owner });
          if (!c.ok) throw new Error(c.detail);
        }
        return "confirmed";
      });
      outcome = r.result;
    } catch (e) {
      outcome = e instanceof Error ? e.message : "error";
    }
    if (outcome === "confirmed") done.push(`${y.by} in ${y.product}`);
    else if (outcome !== "nothing-to-do") failed.push(`${y.by} in ${y.product}: ${outcome}`);
    log(JSON.stringify({ fn: "gate", event: "replacement", product: y.product, by: y.by, outcome }));
  }
  return { done, failed };
}
