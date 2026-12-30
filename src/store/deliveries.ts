// J-147 (ADR-0047 points 3 and 4): a job is delivered by pull requests; the gate records each one it merges, and the
// implementation's is final. Nothing here says a job is proven. Tests: tests/J-147.
import { firstVersions } from "./first-versions.ts";
import type { CheckType, GraphStore } from "./graph-store.ts";

export const DELIVERY = "delivery";

/** Records a merged pull request of a job, once; the implementation stage's is final. Returns the delivery's node ID. */
export async function recordDelivery(store: GraphStore, d: { job: string; pr: string; stage: "tests" | "implementation"; mergedAt: Date; /** J-219: accepted tests that wait for their code, at this commit. */ held?: { commit: string; sha256: string } }): Promise<string> {
  const n = /\/pull\/([0-9]+)$/.exec(d.pr)?.[1] ?? d.pr.replace(/[^A-Za-z0-9]+/g, "-");
  const id = `delivery/${d.job}/${d.stage}/${n}`;
  if (await store.getNode(id)) return id;
  await store.addNode({ id, graph: "exploration", kind: DELIVERY, title: `${d.job} ${d.stage} ${d.pr}`,
    payload: { job: d.job, pr: d.pr, stage: d.stage, final: d.stage === "implementation", mergedAt: d.mergedAt.toISOString(), ...(d.held === undefined ? {} : { heldAt: d.held.commit, testsSha256: d.held.sha256 }) } });
  return id;
}

/** Jobs with a final delivery; before deliveries were recorded, jobs each of whose required check types has passed. */
export async function deliveredJobIds(store: GraphStore, requiredChecks: readonly CheckType[] = ["integration"]): Promise<string[]> {
  const out = new Set<string>();
  for (const d of await store.listNodes({ graph: "exploration", kind: DELIVERY })) if (d.payload?.["final"] === true) out.add(String(d.payload?.["job"]));
  for (const v of await firstVersions(store)) out.add(v.job); // J-249
  for (const j of await store.listNodes({ graph: "prd", kind: "job" })) {
    if (out.has(j.id)) continue;
    // Built before deliveries were recorded: each required check type has passed for its tests at least once.
    const passed = new Set<string>();
    for (const e of await store.listEdges({ kind: "proves", dst: j.id })) for (const ev of await store.listEvidence(e.src)) if (ev.passed) passed.add(ev.checkType);
    if (requiredChecks.every((c) => passed.has(c))) out.add(j.id);
  }
  return [...out].sort((a, b) => Number(a.slice(2)) - Number(b.slice(2)));
}

/**
 * J-184 (ADR-0050 point 1): when the job was last delivered, as an ISO time: its latest final delivery, or, for a job
 * built before deliveries were recorded, when its tests had first passed. undefined: never.
 */
export async function lastDelivered(store: GraphStore, job: string): Promise<string | undefined> {
  const at = (await store.listNodes({ graph: "exploration", kind: DELIVERY }))
    .filter((d) => d.payload?.["job"] === job && d.payload?.["final"] === true).map((d) => String(d.payload?.["mergedAt"] ?? "")).sort().at(-1);
  if (at !== undefined) return at;
  let first: number | undefined;
  for (const e of await store.listEdges({ kind: "proves", dst: job })) {
    for (const ev of await store.listEvidence(e.src)) {
      if (ev.passed && ev.checkType === "integration") first = Math.min(first ?? Infinity, ev.runAt.getTime());
    }
  }
  return first === undefined ? undefined : new Date(first).toISOString();
}
