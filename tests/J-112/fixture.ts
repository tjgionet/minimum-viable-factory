// J-112 fixture: a product store with jobs built by hand (no graph.md), each proved by one test file, and helpers to
// record runs of it. Not a test file itself; the J-112 tests share it.
// Locked once merged: an implementation pull request may not change it (ADR-0005).
import { productStore, type ProductJob } from "../../src/build-job/product-jobs.ts";
import type { CheckType, GraphStore } from "../../src/store/graph-store.ts";

export const C1 = "1".repeat(40);
export const C2 = "2".repeat(40);
export const RUN1 = "https://github.com/tjgionet/tictactoe/actions/runs/1/job/11";
export const RUN2 = "https://github.com/tjgionet/tictactoe/actions/runs/2/job/22";
export const RUN3 = "https://github.com/tjgionet/tictactoe/actions/runs/3/job/33";
export const CHECKS: CheckType[] = ["integration", "type_check"];
export const T1 = new Date("2026-12-21T10:00:00Z");
export const T2 = new Date("2026-12-21T11:00:00Z");
export const T3 = new Date("2026-12-21T12:00:00Z");
export const NOW = new Date("2026-12-21T13:00:00Z");

export const job = (id: string, anchors: string[], requires: string[] = []): ProductJob => ({ id, title: `job ${id}`, requires, anchors, criteria: [] });
export const testOf = (id: string) => `tests/${id}/a.spec.ts`;

/** The jobs, each with one proving test file. */
export async function storeOf(jobs: readonly ProductJob[]): Promise<GraphStore> {
  const s = await productStore(jobs);
  for (const j of jobs) {
    await s.addNode({ id: testOf(j.id), graph: "exploration", kind: "test", title: testOf(j.id) });
    await s.addEdge({ src: testOf(j.id), dst: j.id, kind: "proves" });
  }
  return s;
}

/** One run of a job's test file, for each of the given check types. */
export async function run(s: GraphStore, id: string, o: { at: Date; commit: string; runLink: string; passed?: boolean; checks?: readonly CheckType[] }) {
  for (const checkType of o.checks ?? CHECKS) {
    await s.recordEvidence({ testNode: testOf(id), checkType, runAt: o.at, passed: o.passed ?? true, commit: o.commit, runLink: o.runLink });
  }
}

/** A ChangedSince that answers from a table, and counts how often each commit was asked about. */
export function changes(table: Record<string, readonly string[] | undefined>) {
  const asked = new Map<string, number>();
  const changedSince = async (commit: string) => {
    asked.set(commit, (asked.get(commit) ?? 0) + 1);
    return table[commit];
  };
  return { changedSince, asked };
}
