// J-257 (kit E4): once a job's code is merged, the gate records what its implementer learned, at the commit it reached main as,
// and which earlier facts it relied on. A refused job leaves none (what it learned of its refusal is attempt-fact.ts).
// Tests: tests/J-257.
import type { JobPatch } from "../build-job/job-patch.ts";
import { aboutItsFiles } from "../build-job/learned.ts";
import { underAnchors } from "../proof/stale.ts";
import { recordFacts } from "./facts.ts";
import { productRecords } from "./product-records.ts";
import type { GateAppOptions } from "./product-writer.ts";

export async function recordLearned(app: GateAppOptions, o: { patch: JobPatch; reads: readonly string[]; commit: string }): Promise<{ facts: number; uses: number; commit?: string }> {
  const { patch } = o;
  if ((patch.learned ?? []).length === 0 && (patch.reliedOn ?? []).length === 0) return { facts: 0, uses: 0 };
  const records = productRecords(app);
  const ctx = await records.open(patch.repository), job = ctx.jobs.find((j) => j.id === patch.job);
  if (job === undefined) throw new Error(`${patch.job} is not in ${patch.repository}'s graph.md`);
  const learned = aboutItsFiles(patch.learned ?? [], { job, changed: patch.files.map((f) => f.path), reads: o.reads });
  const done = await records.append(ctx, `${job.id}: what it learned`, async (store) => {
    const shown: string[] = [];
    for (const n of await store.listNodes({ graph: "exploration", kind: "fact" })) if ((await store.listAnchors(n.id)).some((a) => underAnchors(a, job.anchors))) shown.push(n.id);
    const relied = shown.filter((id) => patch.reliedOn?.includes(id));
    const facts = await recordFacts(store, { intentId: job.id, facts: learned.map((f) => ({ statement: f.statement, anchors: f.files, commit: o.commit })), brief: shown, reliedOn: relied }, { now: app.now() });
    return { facts: facts.length, uses: relied.length };
  });
  return { ...done.result, ...(done.commit ? { commit: done.commit } : {}) };
}
