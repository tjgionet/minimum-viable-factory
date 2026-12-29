// J-126 (ADR-0042): criteria are nodes of the product graph, each with a subject: a short label for the behaviour it
// fixes, written by the product owner at the end of the criterion as "[subject: <label>]" and compared exactly.
// A criterion's ID is its job and its place in the job's list: "J-4#8".
// J-127: the tag may also name the criteria it replaces: "[subject: <label>; replaces J-4#8, J-5#2]". A replacement
// waits for the owner's yes (a "supersedes" link in the records), and holds the job off the frontier until then.
import { testNames } from "./locked-tests.ts";

// J-135 (ADR-0045 point 2): a criterion's ID is its job and place ("J-33#2", the old shape) or its source and place
// ("PRD-008-C3", "ER-001-C1", "ADR-0027-C1").
const ID = "(?:J-[0-9]{1,6}#[0-9]{1,3}|(?:PRD-[0-9]{3,6}|ER-[0-9]{3}|ADR-[0-9]{4})-C[0-9]{1,3})";
export const CRITERION_ID = new RegExp(`^${ID}$`);

const MAX_SUBJECT = 60;
export const SUBJECT = /^[a-z0-9](?:[a-z0-9 -]{0,58}[a-z0-9])?$/;
const TAG = /\s*\[subject:\s*([^\]]*)\]\s*$/i;

/** A criterion's text without its subject tag, and the subject (lowercased). Throws on a malformed subject. */
export function splitCriterion(line: string): { text: string; subject?: string; replaces?: string[]; refines?: string[]; unrelated?: string[]; serves?: number[] } {
  const m = TAG.exec(line);
  if (!m) {
    if (/\[subject:/i.test(line)) throw new Error(`a subject tag must end the criterion: ${line.slice(0, 120)}`);
    return { text: line };
  }
  const [subjectPart, ...rest] = m[1]!.split(";");
  const subject = subjectPart!.trim().toLowerCase();
  if (!SUBJECT.test(subject)) throw new Error(`"${subjectPart}" is not a subject: lowercase words, digits and hyphens, at most 60 characters`);
  // J-129: besides "replaces", a part may name the live criteria this one refines or shares only a subject with.
  const links: { replaces?: string[]; refines?: string[]; unrelated?: string[] } = {};
  let serves: number[] | undefined;
  for (const part of rest) {
    // J-133: the outcome's Done when lines the criterion serves, numbered from 1.
    const sv = /^\s*serves\s+([0-9]{1,3}(?:\s*,\s*[0-9]{1,3})*)\s*$/.exec(part);
    if (sv) {
      const ns = sv[1]!.split(",").map((x) => Number(x.trim()));
      if (ns.some((n) => n < 1)) throw new Error(`"${part.trim()}" names line 0; lines are numbered from 1`);
      serves = [...(serves ?? []), ...ns];
      continue;
    }
    const r = new RegExp(`^\\s*(replaces|refines|unrelated)\\s+(${ID}(?:\\s*,\\s*${ID})*)\\s*$`).exec(part);
    if (!r) throw new Error(`"${part.trim()}" is not "replaces J-n#m[, …]", "refines J-n#m[, …]", "unrelated J-n#m[, …]" or "serves N[, …]"`);
    const kind = r[1] as "replaces" | "refines" | "unrelated";
    links[kind] = [...(links[kind] ?? []), ...r[2]!.split(",").map((x) => x.trim())];
  }
  return { text: line.slice(0, m.index).trimEnd(), subject, ...(links.replaces ? { replaces: links.replaces } : {}), ...(links.refines ? { refines: links.refines } : {}), ...(links.unrelated ? { unrelated: links.unrelated } : {}), ...(serves ? { serves } : {}) };
}

/**
 * J-235: whether a criterion's words, its tag aside, speak of another criterion: by its ID, or by saying that a rule is
 * replaced. A criterion is a fact about the product; what it takes the place of is in its tag, where code reads it.
 */
const RULE = "(?:rules?|criteri(?:on|a)|requirements?|mandates?|Done when)";
const OF_ANOTHER = new RegExp(`\\b${ID}\\b|\\b(?:replac|supersed|overrid|amend)\\w*\\b[^.]*\\b${RULE}\\b|\\b${RULE}\\b[^.]*\\b(?:replac|supersed|overrid|amend)\\w*`, "i");
export const aboutAnother = (criterion: string): boolean => OF_ANOTHER.test(criterion.replace(TAG, ""));
export const ABOUT_ANOTHER = "speaks of another criterion; a criterion states its own fact about the product, and only its tag names what it replaces";

/**
 * J-208: an agent's criterion with its subject cut to 60 characters, at a word. A model cannot count characters, and a label
 * two characters too long lost Pong's revision of nine jobs (run 52144909496). Any other fault is left for the checks.
 */
export function shortenSubject(line: string): string {
  const m = TAG.exec(line);
  const subject = m?.[1]!.split(";")[0]!.trim();
  if (subject === undefined || subject.length <= MAX_SUBJECT) return line;
  const cut = subject.slice(0, MAX_SUBJECT + 1).replace(/[ -]+[^ -]*$/, "");
  return SUBJECT.test(cut.toLowerCase()) ? line.slice(0, m!.index) + m![0].replace(subject, () => cut) : line;
}

/** J-208: what is wrong with how a criterion names the outcome lines it serves, of lines 1 to n; undefined if nothing is. */
export function servesProblem(criterion: string, lines: number): string | undefined {
  let serves: number[] | undefined;
  try {
    serves = splitCriterion(criterion).serves;
  } catch (e) {
    return `has a tag that cannot be read: ${(e as Error).message}`;
  }
  if (serves === undefined || serves.length === 0) return `names no outcome line it serves; end its tag with "serves N" (1 to ${lines})`;
  const bad = serves.find((n) => n > lines);
  return bad === undefined ? undefined : `serves line ${bad}, but the outcome has ${lines} Done when line(s)`;
}

// J-133 (ADR-0042 point 1): a test names the criteria it proves at the end of its name, "[J-33#1]" or "[J-33#1, J-33#3]".
const TEST_TAG = new RegExp(`\\s*\\[(${ID}(?:\\s*,\\s*${ID})*)\\]\\s*`, "g");

/** The criteria a test's name names, in order. */
export function criterionTags(name: string): string[] {
  return [...name.matchAll(TEST_TAG)].flatMap((m) => m[1]!.split(",").map((x) => x.trim()));
}

/** A test's name without its criterion tags. */
export function stripCriterionTags(name: string): string {
  return name.replace(TEST_TAG, " ").replace(/\s+/g, " ").trim();
}

/** Each named test of a test file, with the criteria its name names. */
export function testCriteria(source: string): { name: string; criteria: string[] }[] {
  return testNames(source).map((name) => ({ name, criteria: criterionTags(name) }));
}

export interface CriterionNode { id: string; job: string; text: string; subject?: string; replaces?: string[]; refines?: string[]; unrelated?: string[] }

type Lists = readonly (readonly string[] | undefined)[];

/** Every criterion of the given jobs as a node, in job and list order. */
export function criteriaOf(jobs: readonly { id: string; criteria: readonly string[]; subjects?: readonly (string | undefined)[]; replaces?: Lists; refines?: Lists; unrelated?: Lists }[]): CriterionNode[] {
  const out: CriterionNode[] = [];
  const list = (l: Lists | undefined, i: number) => { const x = l?.[i]; return x && x.length ? [...x] : undefined; };
  for (const j of jobs) {
    j.criteria.forEach((text, i) => {
      const subject = j.subjects?.[i];
      const replaces = list(j.replaces, i), refines = list(j.refines, i), unrelated = list(j.unrelated, i);
      out.push({ id: `${j.id}#${i + 1}`, job: j.id, text, ...(subject ? { subject } : {}), ...(replaces ? { replaces } : {}), ...(refines ? { refines } : {}), ...(unrelated ? { unrelated } : {}) });
    });
  }
  return out;
}

/** The criteria a criterion names as replaced, refined or unrelated. */
export function namedBy(c: Pick<CriterionNode, "replaces" | "refines" | "unrelated">): string[] {
  return [...(c.replaces ?? []), ...(c.refines ?? []), ...(c.unrelated ?? [])];
}

export interface UndecidedPair { by: string; other: string; subject: string }

const jobNumber = (id: string) => Number(/^J-([0-9]+)/.exec(id)?.[1] ?? 0);
const placeOf = (id: string) => Number(id.split("#")[1] ?? 0);
const byId = (a: string, b: string) => jobNumber(a) - jobNumber(b) || placeOf(a) - placeOf(b);

/**
 * J-129 (ADR-0042 point 3): two criteria of different jobs with the same subject, where neither names the other as
 * replaced, refined or unrelated and neither is replaced. "by" is the criterion of the later job.
 */
export function undecidedPairs(nodes: readonly CriterionNode[], replaced: ReadonlySet<string>): UndecidedPair[] {
  const live = nodes.filter((n) => n.subject !== undefined && !replaced.has(n.id));
  const out: UndecidedPair[] = [];
  for (const a of live) {
    for (const b of live) {
      if (a.job === b.job || a.subject !== b.subject || jobNumber(a.job) <= jobNumber(b.job)) continue;
      if (namedBy(a).includes(b.id) || namedBy(b).includes(a.id)) continue;
      out.push({ by: a.id, other: b.id, subject: a.subject! });
    }
  }
  return out.sort((x, y) => byId(x.by, y.by) || byId(x.other, y.other));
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
  return new Set((await store.listEdges({ kind: SUPERSEDES })).filter((e) => CRITERION_ID.test(e.src) && CRITERION_ID.test(e.dst)).map((e) => e.dst));
}
