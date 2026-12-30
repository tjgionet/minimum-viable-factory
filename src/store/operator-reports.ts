// J-242 (ADR-0056): what the operator found, in the records of the project whose work is stuck. It comes from an agent's job, so it is
// checked whole before it is written. It is a report: nothing here counts as the owner's yes, or lets anything go on.
// Tests: tests/J-242.
import { randomUUID } from "node:crypto";
import type { GraphStore } from "./graph-store.ts";

export const OPERATOR_REPORT = "operator-report";
/** Where what would mend it belongs. */
export const PLACES = ["plan", "tests", "code", "factory", "owner"] as const;
export interface Found { why: string; proposal: string; place: (typeof PLACES)[number]; /** Words the owner may send the job back with. */ words: string; touches: string[]; /** J-253: the test's own lines that show it is wrong, found in it by code. */ lines?: string }
export interface OperatorReport {
  cause: string;
  title: string;
  /** What the agent was shown, by code. */
  read: string[];
  found?: Found;
  /** Instead of found: what it would have to see. */
  missing?: string;
}

const keys = (v: unknown, want: string) => typeof v === "object" && v !== null && !Array.isArray(v) && Object.keys(v).sort().join() === want;
const words = (v: unknown, max: number): v is string => typeof v === "string" && v.length <= max && v.trim() !== "" && !/[\u0000-\u001f\u007f\u2028\u2029]/.test(v);
const list = (v: unknown, most: number, max: number) => Array.isArray(v) && v.length <= most && v.every((x) => words(x, max));

/** Throws unless the value is a whole report. */
export function checkOperatorReport(v: unknown): OperatorReport {
  const bad = (why: string): never => { throw new Error(`not an operator's report: ${why}`); };
  const r = v as OperatorReport;
  if (!keys(v, "cause,found,read,title") && !keys(v, "cause,missing,read,title")) bad("its fields");
  if (!/^[0-9a-f]{32}$/.test(String(r.cause)) || !words(r.title, 300)) bad("what is stuck");
  if (!list(r.read, 200, 700)) bad("what was read");
  if (r.found === undefined) return words(r.missing, 500) ? r : bad("what is missing");
  const f = r.found;
  if ((!keys(f, "place,proposal,touches,why,words") && !(keys(f, "lines,place,proposal,touches,why,words") && words(f.lines, 1000))) || !words(f.why, 1000) || !words(f.proposal, 1000) || !words(f.words, 1000) || !PLACES.includes(f.place) || !list(f.touches, 20, 300)) bad("what was found");
  return r;
}

export async function recordOperatorReport(store: GraphStore, report: OperatorReport, at: Date): Promise<string> {
  const r = checkOperatorReport(report), id = randomUUID();
  await store.addNode({ id, graph: "exploration", kind: OPERATOR_REPORT, title: `the operator on: ${r.title}`.slice(0, 200), payload: { ...r, at: at.toISOString() } });
  return id;
}

export async function operatorReports(store: GraphStore): Promise<(OperatorReport & { at: string })[]> {
  return (await store.listNodes({ graph: "exploration", kind: OPERATOR_REPORT })).map((n) => n.payload as unknown as OperatorReport & { at: string });
}
