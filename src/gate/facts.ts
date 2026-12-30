// Workers write back facts (PRD-001, J-401; kit E4). The gate records the facts a worker returns before it
// releases its claim: each a short statement, anchored to the files it concerns, stamped with the commit it was
// observed at. Each becomes a fact node the intent yields. A `uses` edge records each fact the worker's brief
// contained and its trace shows it relied on: a fact it was never given cannot have been used. A worker's facts are
// its own words, untrusted: they are checked for shape, and a batch with any malformed fact is refused whole.
import { randomUUID } from "node:crypto";
import type { GraphStore } from "../store/graph-store.ts";

export interface FactInput {
  statement: string;
  /** Repository-relative paths the fact concerns. */
  anchors: string[];
  /** The full commit SHA the fact was observed at. */
  commit: string;
}

export interface FactWriteBack {
  /** The intent, or the job (J-257), the facts come from. */
  intentId: string;
  facts: FactInput[];
  /** Ids of the facts the worker's brief contained. */
  brief: string[];
  /** Ids of the facts the worker's trace shows it relied on. */
  reliedOn: string[];
}

const MAX_STATEMENT = 500;
const SHA = /^[0-9a-f]{40}$/;

function problem(f: FactInput, i: number): string | undefined {
  if (typeof f.statement !== "string" || f.statement.trim() === "") return `fact ${i + 1} has no statement`;
  if (f.statement.length > MAX_STATEMENT) return `fact ${i + 1} is longer than ${MAX_STATEMENT} characters`;
  if (!Array.isArray(f.anchors) || f.anchors.length === 0) return `fact ${i + 1} has no anchor`;
  for (const a of f.anchors) {
    const segments = typeof a === "string" ? a.split("/") : [];
    if (typeof a !== "string" || a.startsWith("/") || a.includes("\\") || segments.some((s) => s === "" || s === "." || s === "..")) {
      return `fact ${i + 1} has an anchor that is not a repository-relative path: ${JSON.stringify(a)}`;
    }
  }
  if (typeof f.commit !== "string" || !SHA.test(f.commit)) return `fact ${i + 1} is not stamped with a full commit SHA`;
  return undefined;
}

/** Records the facts and the edges. Returns the new fact ids, in the order given. */
export async function recordFacts(store: GraphStore, input: FactWriteBack, ctx: { now: Date }): Promise<string[]> {
  const intent = await store.getNode(input.intentId);
  // J-257: a product's records hold no intents, so a merged job stands for its own.
  if (!intent || (intent.kind !== "intent" && intent.kind !== "job")) throw new Error(`no intent ${input.intentId}`);
  for (const [i, f] of input.facts.entries()) {
    const why = problem(f, i);
    if (why) throw new Error(`refused the facts from ${input.intentId}: ${why}`);
  }

  const ids: string[] = [];
  for (const f of input.facts) {
    const id = randomUUID();
    await store.addNode({
      id, graph: "exploration", kind: "fact", title: f.statement.slice(0, 120),
      payload: { statement: f.statement, commit: f.commit, recordedAt: ctx.now.toISOString() },
    });
    for (const a of new Set(f.anchors)) await store.addAnchor(id, a);
    await store.addEdge({ src: input.intentId, dst: id, kind: "yields" });
    ids.push(id);
  }

  const relied = new Set(input.reliedOn);
  for (const id of new Set(input.brief)) {
    if (!relied.has(id)) continue;
    if ((await store.getNode(id))?.kind !== "fact") continue;
    await store.addEdge({ src: input.intentId, dst: id, kind: "uses" });
  }
  return ids;
}
