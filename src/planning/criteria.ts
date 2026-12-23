// J-126 (ADR-0042): criteria are nodes of the product graph, each with a subject: a short label for the behaviour it
// fixes, written by the product owner at the end of the criterion as "[subject: <label>]" and compared exactly.
// A criterion's ID is its job and its place in the job's list: "J-4#8".
// J-127: the tag may also name the criteria it replaces: "[subject: <label>; replaces J-4#8, J-5#2]". A replacement
// waits for the owner's yes (a "supersedes" link in the records), and holds the job off the frontier until then.
export const SUBJECT = /^[a-z0-9](?:[a-z0-9 -]{0,58}[a-z0-9])?$/;
const TAG = /\s*\[subject:\s*([^\]]*)\]\s*$/i;

/** A criterion's text without its subject tag, and the subject (lowercased). Throws on a malformed subject. */
export function splitCriterion(line: string): { text: string; subject?: string; replaces?: string[] } {
  const m = TAG.exec(line);
  if (!m) {
    if (/\[subject:/i.test(line)) throw new Error(`a subject tag must end the criterion: ${line.slice(0, 120)}`);
    return { text: line };
  }
  const [subjectPart, ...rest] = m[1]!.split(";");
  const subject = subjectPart!.trim().toLowerCase();
  if (!SUBJECT.test(subject)) throw new Error(`"${subjectPart}" is not a subject: lowercase words, digits and hyphens, at most 60 characters`);
  let replaces: string[] | undefined;
  for (const part of rest) {
    const r = /^\s*replaces\s+(J-[0-9]{1,6}#[0-9]{1,3}(?:\s*,\s*J-[0-9]{1,6}#[0-9]{1,3})*)\s*$/.exec(part);
    if (!r) throw new Error(`"${part.trim()}" is not "replaces J-n#m[, …]"`);
    replaces = [...(replaces ?? []), ...r[1]!.split(",").map((x) => x.trim())];
  }
  return { text: line.slice(0, m.index).trimEnd(), subject, ...(replaces ? { replaces } : {}) };
}

export interface CriterionNode { id: string; job: string; text: string; subject?: string; replaces?: string[] }

/** Every criterion of the given jobs as a node, in job and list order. */
export function criteriaOf(jobs: readonly { id: string; criteria: readonly string[]; subjects?: readonly (string | undefined)[]; replaces?: readonly (readonly string[] | undefined)[] }[]): CriterionNode[] {
  const out: CriterionNode[] = [];
  for (const j of jobs) {
    j.criteria.forEach((text, i) => {
      const subject = j.subjects?.[i];
      const replaces = j.replaces?.[i];
      out.push({ id: `${j.id}#${i + 1}`, job: j.id, text, ...(subject ? { subject } : {}), ...(replaces && replaces.length ? { replaces: [...replaces] } : {}) });
    });
  }
  return out;
}

export const SUPERSEDES = "supersedes";

/** Replacements the PRDs state that the owner has not yet confirmed: { by, replaces }. */
export async function pendingReplacements(store: { listNodes(q: { graph?: "prd"; kind?: string }): Promise<{ id: string; payload?: Record<string, unknown> }[]>; listEdges(q: { kind?: "supersedes"; src?: string; dst?: string }): Promise<{ src: string; dst: string }[]> }, kind: string):
  Promise<{ by: string; replaces: string }[]> {
  const out: { by: string; replaces: string }[] = [];
  for (const n of await store.listNodes({ graph: "prd", kind })) {
    const r = n.payload?.["replaces"];
    if (!Array.isArray(r)) continue;
    for (const old of r) {
      if (typeof old !== "string") continue;
      const done = await store.listEdges({ kind: SUPERSEDES, src: n.id, dst: old });
      if (done.length === 0) out.push({ by: n.id, replaces: old });
    }
  }
  return out;
}

/** The criteria the owner has confirmed as replaced. */
export async function replacedCriteria(store: { listEdges(q: { kind?: "supersedes" }): Promise<{ src: string; dst: string }[]> }): Promise<Set<string>> {
  return new Set((await store.listEdges({ kind: SUPERSEDES })).filter((e) => /^J-[0-9]+#[0-9]+$/.test(e.src) && /^J-[0-9]+#[0-9]+$/.test(e.dst)).map((e) => e.dst));
}
