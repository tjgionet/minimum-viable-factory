// J-124: the gate records an agent workflow run's run record in its product's records, once (the kit's `runs` table).
// The agent job hands it over as one base64 line; the gate decodes it strictly and checks that its run is this
// workflow run, so no job can record another run's cost.
import type { GraphStore, RunRecord } from "../store/graph-store.ts";

/** Records the run unless a record with its runId is already there. Returns whether it was recorded. */
export async function recordRunOnce(store: GraphStore, run: RunRecord): Promise<boolean> {
  if ((await store.listRuns()).some((r) => r.runId === run.runId)) return false;
  await store.recordRun(run);
  return true;
}

/** Whether a run ID names this workflow run (any of its agent jobs), as GITHUB_REPOSITORY and GITHUB_RUN_ID give it. */
export function isThisWorkflowRun(runId: string, env: Record<string, string | undefined>): boolean {
  const prefix = `https://github.com/${env["GITHUB_REPOSITORY"] ?? ""}/actions/runs/${env["GITHUB_RUN_ID"] ?? ""}/attempts/`;
  return env["GITHUB_RUN_ID"] !== undefined && runId.startsWith(prefix);
}
