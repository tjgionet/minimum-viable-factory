// J-257 (kit E4): what an implementer says a later job on the same files needs and could not see from the code. Its own words:
// kept short, about files it changed or was shown, and shown to a later job as data. Tests: tests/J-257.
import { plainPath } from "./paths.ts";
import { underAnchors } from "../proof/stale.ts";
import type { ProductJob } from "./product-store.ts";

export interface Learned { statement: string; files: string[] }
export const MAX_LEARNED = 3;
const MAX_STATEMENT = 300, MAX_FILES = 5, MAX_RELIED_ON = 50;
const ID = /^[A-Za-z0-9-]{1,64}$/;
const oneLine = (s: string) => s.replace(/[\s\u0000-\u001f\u007f]+/g, " ").trim();

/** Whether a value handed over is exactly what keepLearned gives. */
export const isLearned = (v: unknown): v is Learned[] => Array.isArray(v) && v.length <= MAX_LEARNED && v.every((f) =>
  typeof f === "object" && f !== null && JSON.stringify(Object.keys(f).sort()) === '["files","statement"]' &&
  typeof f.statement === "string" && f.statement !== "" && f.statement.length <= MAX_STATEMENT && oneLine(f.statement) === f.statement &&
  Array.isArray(f.files) && f.files.length > 0 && f.files.length <= MAX_FILES && f.files.every((p: unknown) => typeof p === "string" && plainPath(p)));
export const isReliedOn = (v: unknown): v is string[] => Array.isArray(v) && v.length <= MAX_RELIED_ON && v.every((x) => typeof x === "string" && ID.test(x));

/** What can be kept of an agent's answer. The rest is dropped: a remark is no reason to refuse work that was paid for. */
export function readLearned(v: unknown): Learned[] {
  const out: Learned[] = [];
  for (const f of Array.isArray(v) ? v as { statement?: unknown; files?: unknown }[] : []) {
    if (typeof f?.statement !== "string" || !Array.isArray(f.files)) continue;
    const one = { statement: oneLine(f.statement), files: [...new Set(f.files.filter((p): p is string => typeof p === "string" && plainPath(p)))].slice(0, MAX_FILES) };
    if (isLearned([one]) && out.length < MAX_LEARNED) out.push(one);
  }
  return out;
}
export const readReliedOn = (v: unknown): string[] => [...new Set((Array.isArray(v) ? v : []).filter((x): x is string => typeof x === "string" && ID.test(x)))].slice(0, MAX_RELIED_ON);

/** Only what is about files the job changed, read, or was shown: those under its anchors, and the tests. */
export function aboutItsFiles(learned: readonly Learned[], o: { job: Pick<ProductJob, "anchors">; changed: readonly string[]; reads: readonly string[] }): Learned[] {
  const seen = (p: string) => o.changed.includes(p) || o.reads.includes(p) || p.startsWith("tests/") || underAnchors(p, o.job.anchors);
  return learned.map((f) => ({ ...f, files: f.files.filter(seen) })).filter((f) => f.files.length > 0);
}
