// J-126 (ADR-0042): criteria are nodes of the product graph, each with a subject: a short label for the behaviour it
// fixes, written by the product owner at the end of the criterion as "[subject: <label>]" and compared exactly.
// A criterion's ID is its job and its place in the job's list: "J-4#8".
export const SUBJECT = /^[a-z0-9](?:[a-z0-9 -]{0,58}[a-z0-9])?$/;
const TAG = /\s*\[subject:\s*([^\]]*)\]\s*$/i;

/** A criterion's text without its subject tag, and the subject (lowercased). Throws on a malformed subject. */
export function splitCriterion(line: string): { text: string; subject?: string } {
  const m = TAG.exec(line);
  if (!m) {
    if (/\[subject:/i.test(line)) throw new Error(`a subject tag must end the criterion: ${line.slice(0, 120)}`);
    return { text: line };
  }
  const subject = m[1]!.trim().toLowerCase();
  if (!SUBJECT.test(subject)) throw new Error(`"${m[1]}" is not a subject: lowercase words, digits and hyphens, at most 60 characters`);
  return { text: line.slice(0, m.index).trimEnd(), subject };
}

export interface CriterionNode { id: string; job: string; text: string; subject?: string }

/** Every criterion of the given jobs as a node, in job and list order. */
export function criteriaOf(jobs: readonly { id: string; criteria: readonly string[]; subjects?: readonly (string | undefined)[] }[]): CriterionNode[] {
  const out: CriterionNode[] = [];
  for (const j of jobs) {
    j.criteria.forEach((text, i) => {
      const subject = j.subjects?.[i];
      out.push({ id: `${j.id}#${i + 1}`, job: j.id, text, ...(subject ? { subject } : {}) });
    });
  }
  return out;
}
