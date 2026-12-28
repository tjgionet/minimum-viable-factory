// J-193 (ADR-0053 point 4): the owner stops a project's automatic runs, and starts them again, in enterprise/runs.json: the
// last entry of a project is in force, and with none they run. It reads no file, so the console can carry it. Tests: tests/J-193.
export const RUNS_PATH = "enterprise/runs.json";
export interface RunsDecision { product: string; runs: "stop" | "start"; approvedBy: string; reason: string; on: string }

const FIELDS = "product,runs,approvedBy,reason,on";
export function parseRunsDecisions(text: string): RunsDecision[] {
  const list: unknown = JSON.parse(text);
  if (!Array.isArray(list)) throw new Error("the runs file is not a list");
  return list.map((v) => {
    const r = (v ?? {}) as Record<string, unknown>;
    if (Object.keys(r).join() !== FIELDS || !/^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/.test(String(r["product"])) || (r["runs"] !== "stop" && r["runs"] !== "start")
      || r["approvedBy"] !== "owner" || typeof r["reason"] !== "string" || r["reason"].trim() === "" || !/^\d{4}-\d{2}-\d{2}$/.test(String(r["on"]))) throw new Error(`the decision on the runs of ${String(r["product"])} is not whole`);
    return r as unknown as RunsDecision;
  });
}

export const lastDecision = (list: readonly RunsDecision[], product: string): RunsDecision | undefined =>
  list.filter((d) => d.product.toLowerCase() === product.toLowerCase()).at(-1);
export const isStopped = (list: readonly RunsDecision[], product: string): boolean => lastDecision(list, product)?.runs === "stop";
