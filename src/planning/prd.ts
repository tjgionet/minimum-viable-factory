// Reads a product's PRD and job files: their jobs, criteria and Done when lines. It reads text and nothing else, so the
// console can carry it (J-182). Tests: tests/J-103/reviewer.test.ts, tests/J-182/real-product.test.ts.
import { splitCriterion } from "./criteria.ts";

export interface ReviewedJob { id: string; title: string; criteria: string[]; subjects?: (string | undefined)[]; replaces?: (string[] | undefined)[]; refines?: (string[] | undefined)[]; unrelated?: (string[] | undefined)[]; serves?: (number[] | undefined)[]; pursues?: string[] }

/** The jobs in a product's PRD file: each "### J-n Title" section, and its "- " criteria lines. */
export function prdJobs(text: string): ReviewedJob[] {
  const jobs: ReviewedJob[] = [];
  let current: ReviewedJob | undefined;
  for (const line of text.split(/\r?\n/)) {
    const heading = /^###\s+(J-[0-9]+)\s+(.*\S)\s*$/.exec(line);
    if (heading) {
      current = { id: heading[1]!, title: heading[2]!, criteria: [] };
      jobs.push(current);
      continue;
    }
    if (/^#{1,3}\s/.test(line)) {
      current = undefined;
      continue;
    }
    // J-135 (ADR-0045): a job of the new shape names the criteria it pursues.
    const pursues = /^Pursues:\s*(.*?)\.?\s*$/.exec(line);
    if (current && pursues) {
      current.pursues = pursues[1]!.split(",").map((x) => x.trim()).filter((x) => x !== "");
      continue;
    }
    const item = /^\s*-\s+(.*\S)\s*$/.exec(line);
    if (current && item) {
      // J-126 (ADR-0042): a criterion may end with its subject, "[subject: <label>]"; the text is kept without it.
      const c = splitCriterion(item[1]!);
      current.criteria.push(c.text);
      if (c.subject !== undefined) {
        current.subjects ??= [];
        current.subjects[current.criteria.length - 1] = c.subject;
      }
      if (c.replaces !== undefined) {
        current.replaces ??= [];
        current.replaces[current.criteria.length - 1] = c.replaces;
      }
      // J-129: the live criteria it refines, or shares only a subject with.
      for (const k of ["refines", "unrelated"] as const) {
        if (c[k] !== undefined) { current[k] ??= []; current[k]![current.criteria.length - 1] = c[k]; }
      }
      // J-133: the outcome's Done when lines it serves.
      if (c.serves !== undefined) { current.serves ??= []; current.serves[current.criteria.length - 1] = c.serves; }
    }
  }
  // Subjects line up with criteria; a job with none keeps no subjects field.
  for (const j of jobs) if (j.subjects) j.subjects = j.criteria.map((_, i) => j.subjects![i]);
  for (const j of jobs) if (j.replaces) j.replaces = j.criteria.map((_, i) => j.replaces![i]);
  for (const j of jobs) for (const k of ["refines", "unrelated"] as const) if (j[k]) j[k] = j.criteria.map((_, i) => j[k]![i]);
  for (const j of jobs) if (j.serves) j.serves = j.criteria.map((_, i) => j.serves![i]);
  return jobs;
}

/** J-135 (ADR-0045 point 2): a criterion of a PRD of the new shape, listed once under "## Criteria". */
export interface SourcedCriterion { id: string; text: string; subject?: string; serves?: number[]; replaces?: string[]; refines?: string[]; unrelated?: string[] }

/** A PRD's "## Criteria" list: "- PRD-008-C3 <text> [subject: …; serves 2]". An ID not of this PRD throws. */
export function prdCriteria(text: string): SourcedCriterion[] {
  const prd = /^#\s+(PRD-[0-9]{3,6})\b/m.exec(text)?.[1];
  const lines = text.split(/\r?\n/);
  const at = lines.findIndex((l) => /^##\s+Criteria\s*$/i.test(l));
  if (at < 0) return [];
  const out: SourcedCriterion[] = [];
  for (const line of lines.slice(at + 1)) {
    if (/^#{1,3}\s/.test(line)) break;
    const item = /^\s*-\s+(\S+)\s+(.*\S)\s*$/.exec(line);
    if (!item) continue;
    const id = item[1]!;
    if (prd === undefined || !new RegExp(`^${prd}-C[0-9]{1,3}$`).test(id)) throw new Error(`${id} is not a criterion of ${prd ?? "this PRD"}: its ID is "${prd ?? "PRD-n"}-C<n>"`);
    if (out.some((c) => c.id === id)) throw new Error(`${id} is listed twice`);
    const c = splitCriterion(item[2]!);
    out.push({ id, text: c.text, ...(c.subject ? { subject: c.subject } : {}), ...(c.serves ? { serves: c.serves } : {}), ...(c.replaces ? { replaces: c.replaces } : {}), ...(c.refines ? { refines: c.refines } : {}), ...(c.unrelated ? { unrelated: c.unrelated } : {}) });
  }
  return out;
}

/**
 * J-140 follow-up: a new-shape job lists no criteria of its own; its criteria are those it pursues, resolved from the
 * PRDs' "## Criteria" lists (texts and subjects, in its Pursues order). Jobs of the old shape are returned as they are.
 */
export function resolvePursued(jobs: readonly ReviewedJob[], prdTexts: Iterable<string | undefined>): ReviewedJob[] {
  const byId = new Map<string, SourcedCriterion>();
  for (const t of prdTexts) if (t !== undefined) for (const c of prdCriteria(t)) byId.set(c.id, c);
  return jobs.map((j) => {
    if (!j.pursues || j.criteria.length > 0) return j;
    const cs = j.pursues.map((id) => byId.get(id)).filter((c): c is SourcedCriterion => c !== undefined);
    return { ...j, criteria: cs.map((c) => c.text), subjects: cs.map((c) => c.subject) };
  });
}

/** J-234: the PRD with its copy of the outcome's "Done when" list brought up to the outcome. One without the list stays as it is. */
export function withDoneWhen(text: string, doneWhen: readonly string[]): string {
  const lines = text.split("\n");
  const at = lines.findIndex((l) => /^##\s+Done when\s*$/i.test(l));
  if (at < 0 || doneWhen.length === 0) return text;
  const end = lines.findIndex((l, i) => i > at && /^#{1,3}\s/.test(l));
  const old = lines.slice(at + 1, end < 0 ? undefined : end);
  const items = old.flatMap((l, i) => (/^\s*-\s+\S/.test(l) ? [i] : []));
  if (items.length === 0) return text;
  const list = [...old.slice(0, items[0]), ...doneWhen.map((d) => `- ${d}`), ...old.slice(items.at(-1)! + 1)];
  return [...lines.slice(0, at + 1), ...list, ...(end < 0 ? [] : lines.slice(end))].join("\n");
}

/** J-133: a PRD's "## Done when" lines, in order, as the outcome gave them. */
export function doneWhenOf(text: string): string[] {
  const lines = text.split(/\r?\n/);
  const at = lines.findIndex((l) => /^##\s+Done when\s*$/i.test(l));
  if (at < 0) return [];
  const out: string[] = [];
  for (const line of lines.slice(at + 1)) {
    if (/^#{1,3}\s/.test(line)) break;
    const item = /^\s*-\s+(.*\S)\s*$/.exec(line);
    if (item) out.push(item[1]!);
  }
  return out;
}
