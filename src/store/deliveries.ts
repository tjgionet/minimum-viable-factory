// J-147 (ADR-0047 points 3 and 4): a job is delivered by pull requests; the gate records each one it merges, and the
// implementation's is final. Nothing here says a job is proven. Tests: tests/J-147.
import type { GraphStore } from "./graph-store.ts";

export const DELIVERY = "delivery";

/** Records a merged pull request of a job, once; the implementation stage's is final. Returns the delivery's node ID. */
export async function recordDelivery(store: GraphStore, d: { job: string; pr: string; stage: "tests" | "implementation"; mergedAt: Date }): Promise<string> {
  const n = /\/pull\/([0-9]+)$/.exec(d.pr)?.[1] ?? d.pr.replace(/[^A-Za-z0-9]+/g, "-");
  const id = `delivery/${d.job}/${d.stage}/${n}`;
  if (await store.getNode(id)) return id;
  await store.addNode({ id, graph: "exploration", kind: DELIVERY, title: `${d.job} ${d.stage} ${d.pr}`,
    payload: { job: d.job, pr: d.pr, stage: d.stage, final: d.stage === "implementation", mergedAt: d.mergedAt.toISOString() } });
  return id;
}

/** Jobs with a final delivery; before deliveries were recorded, jobs with passing integration evidence on their tests. */
export async function deliveredJobIds(store: GraphStore): Promise<string[]> {
  const out = new Set<string>();
  for (const d of await store.listNodes({ graph: "exploration", kind: DELIVERY })) if (d.payload?.["final"] === true) out.add(String(d.payload?.["job"]));
  for (const j of await store.listNodes({ graph: "prd", kind: "job" })) {
    if (out.has(j.id)) continue;
    for (const e of await store.listEdges({ kind: "proves", dst: j.id })) {
      if ((await store.listEvidence(e.src)).some((ev) => ev.checkType === "integration" && ev.passed)) { out.add(j.id); break; }
    }
  }
  return [...out].sort((a, b) => Number(a.slice(2)) - Number(b.slice(2)));
}
