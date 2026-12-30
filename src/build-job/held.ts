// J-219: the accepted tests in a product's records, for a job's agents, which read them before the product's jobs are known.
import { MemoryGraphStore } from "../store/memory.ts";
import { REFUSED_ATTEMPT } from "../store/attempts.ts";
import { heldTests, type HeldTests } from "../store/held-tests.ts";

export async function heldIn(texts: ReadonlyMap<string, string | undefined>): Promise<HeldTests[]> {
  const store = new MemoryGraphStore();
  for (const line of (texts.get("nodes.jsonl") ?? "").split("\n").filter((l) => l !== "")) {
    const r = JSON.parse(line) as { op: string; node?: { id: string; kind: string } };
    if (r.op === "node" && (r.node?.kind === "delivery" || r.node?.kind === REFUSED_ATTEMPT) && !(await store.getNode(r.node.id))) await store.addNode(r.node as never);
  }
  return [...(await heldTests(store)).values()];
}
