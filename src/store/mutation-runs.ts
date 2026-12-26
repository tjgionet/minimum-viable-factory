// J-172 (kit V4): a mutation run in a product's records. An exploration node with no edges, so it changes neither proof
// nor the frontier. Tests: tests/J-172/mutation-records.test.ts.
import { randomUUID } from "node:crypto";
import { MAX_LINE, type MutationReport } from "../measure/mutation.ts";
import type { GraphStore } from "./graph-store.ts";

export const MUTATION_RUN = "mutation-run";
export type MutationRun = MutationReport & { at: string };

const keys = (v: unknown, want: string) => typeof v === "object" && v !== null && !Array.isArray(v) && Object.keys(v).sort().join() === want;
const count = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;
const text = (v: unknown) => typeof v === "string" && v.length <= MAX_LINE && !/[\u0000-\u0008\u000a-\u001f\u007f\u2028\u2029]/.test(v);

/** Throws unless the value is a whole report whose counts add up. */
export function checkReport(v: unknown): MutationReport {
  if (!keys(v, "commit,invalid,missed,noticed,total,tried")) throw new Error("not a mutation report");
  const r = v as MutationReport;
  if (typeof r.commit !== "string" || !/^[0-9a-f]{40}$/.test(r.commit)) throw new Error("the report names no commit");
  if (![r.total, r.tried, r.noticed, r.invalid].every(count) || !Array.isArray(r.missed)) throw new Error("the report's counts are not counts");
  if (r.tried > r.total || r.tried !== r.noticed + r.invalid + r.missed.length) throw new Error("the report's counts do not add up");
  for (const m of r.missed) {
    if (!keys(m, "after,before,line,path") || typeof m.path !== "string" || !/^src\/[\w./-]{1,300}\.ts$/.test(m.path) || m.path.split("/").some((p) => p === "." || p === ".." || p === "")
      || !count(m.line) || m.line === 0 || !text(m.before) || !text(m.after)) throw new Error("a missed change is not a source file's line and its change");
  }
  return r;
}

export async function recordMutationRun(store: GraphStore, report: MutationReport, at: Date): Promise<string> {
  const r = checkReport(report);
  const id = randomUUID();
  await store.addNode({ id, graph: "exploration", kind: MUTATION_RUN, title: `mutation run at ${r.commit.slice(0, 7)}: ${r.missed.length} missed of ${r.tried} tried`, payload: { ...r, at: at.toISOString() } });
  return id;
}

export async function mutationRuns(store: GraphStore): Promise<MutationRun[]> {
  return (await store.listNodes({ graph: "exploration", kind: MUTATION_RUN })).map((n) => n.payload as unknown as MutationRun).sort((a, b) => a.at.localeCompare(b.at));
}
