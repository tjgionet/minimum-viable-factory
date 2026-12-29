// J-212 (ADR-0052 point 2; kit E10): a search for more of a fault, in the records of the project that paid for it. What was
// searched is kept even when nothing was found. The report comes from an agent's job, so it is checked whole before
// anything is written. Each match kept is a follow-up (src/store/follow-ups.ts). Tests: tests/J-212.
import { randomUUID } from "node:crypto";
import type { GraphStore } from "./graph-store.ts";
import type { SearchReport } from "../search/variant-search.ts";

export const VARIANT_SEARCH = "variant-search";

const keys = (v: unknown, want: string) => typeof v === "object" && v !== null && !Array.isArray(v) && Object.keys(v).sort().join() === want;
const text = (v: unknown, max: number): v is string => typeof v === "string" && v.length <= max && !/[\u0000-\u001f\u007f\u2028\u2029]/.test(v);
const words = (v: unknown, max: number) => text(v, max) && v.trim() !== "";
const count = (v: unknown) => Number.isSafeInteger(v) && (v as number) >= 0;
const REPOSITORY = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}$/;

/** J-225: a fault that what was known did not tell, so nothing was searched for. `known` is what was known, as a hash. */
export const UNTOLD_FAULT = "untold-fault";
export interface UntoldFault { fault: string; title: string; known: string; missing: string }

/** Throws unless the value is a whole report of a fault that could not be told. */
export function checkUntold(v: unknown): UntoldFault {
  const r = v as UntoldFault;
  if (!keys(v, "fault,known,missing,title") || !/^[0-9a-f]{32}$/.test(String(r.fault)) || !/^[0-9a-f]{64}$/.test(String(r.known)) || !words(r.title, 300) || !words(r.missing, 500)) throw new Error("not a report of a fault that could not be told");
  return r;
}
export async function recordUntold(store: GraphStore, report: UntoldFault, at: Date): Promise<string> {
  const r = checkUntold(report), id = randomUUID();
  await store.addNode({ id, graph: "exploration", kind: UNTOLD_FAULT, title: `could not tell: ${r.title}`.slice(0, 200), payload: { ...r, at: at.toISOString() } });
  return id;
}
export async function untoldFaults(store: GraphStore): Promise<UntoldFault[]> {
  return (await store.listNodes({ graph: "exploration", kind: UNTOLD_FAULT })).map((n) => n.payload as unknown as UntoldFault);
}

/** Throws unless the value is a whole report of a search of the places it names. */
export function checkSearch(v: unknown): SearchReport {
  const bad = (why: string): never => { throw new Error(`not a search's report: ${why}`); };
  if (!keys(v, "fault,kept,notShown,patterns,searched,setAside,title")) bad("its fields");
  const r = v as SearchReport;
  if (!/^[0-9a-f]{32}$/.test(String(r.fault)) || !words(r.title, 300)) bad("the fault");
  if (!Array.isArray(r.searched) || r.searched.length === 0 || r.searched.length > 100 || !r.searched.every((p) => keys(p, "commit,files,repository") && REPOSITORY.test(String(p.repository)) && /^[0-9a-f]{40}$/.test(String(p.commit)) && count(p.files))) bad("what was searched");
  if (!Array.isArray(r.patterns) || r.patterns.length === 0 || r.patterns.length > 5 || !r.patterns.every((p) => keys(p, "pattern,why") && words(p.pattern, 300) && text(p.why, 500))) bad("its patterns");
  const places = new Set(r.searched.map((p) => p.repository));
  for (const list of [r.kept, r.setAside]) {
    if (!Array.isArray(list) || list.length > 60) bad("its matches");
    for (const m of list) {
      if (!keys(m, "line,path,reason,repository,text") || !places.has(m.repository) || !words(m.path, 500) || m.path.startsWith("/") || m.path.split("/").includes("..") || !count(m.line) || m.line === 0 || !text(m.text, 300) || !words(m.reason, 500)) bad("a match");
    }
  }
  if (!Array.isArray(r.notShown) || !r.notShown.every((x) => words(x, 700))) bad("what was not shown");
  return r;
}

export async function recordVariantSearch(store: GraphStore, report: SearchReport, at: Date): Promise<string> {
  const r = checkSearch(report);
  const id = randomUUID();
  await store.addNode({ id, graph: "exploration", kind: VARIANT_SEARCH, title: `search for more like: ${r.title}`.slice(0, 200), payload: { ...r, at: at.toISOString() } });
  return id;
}

export async function variantSearches(store: GraphStore): Promise<(SearchReport & { id: string; at: string })[]> {
  return (await store.listNodes({ graph: "exploration", kind: VARIANT_SEARCH })).map((n) => ({ ...(n.payload as unknown as SearchReport & { at: string }), id: n.id }));
}
