// J-143 (ADR-0045 point 6, ADR-0047 point 1): every factory ADR is an architecture mandate made of criteria, each
// naming the tests that prove it, and concepts, guidance. Pure; the caller reads the files. Tests: tests/J-143.
// J-159 (kit 0.19.0): one test per criterion, written [test: <file> "<test name>"]. Tests: tests/J-159.
import { testNames } from "../planning/locked-tests.ts";

export interface AdrCriterion { id: string; text: string; tests: string[]; test?: { path: string; name: string } }
export interface AdrConcept { id: string; text: string }
export interface AdrMandate { criteria: AdrCriterion[]; concepts: AdrConcept[] }

function section(text: string, heading: string): string[] {
  const lines = text.split("\n");
  const at = lines.findIndex((l) => l.trim() === `## ${heading}`);
  if (at < 0) return [];
  const out: string[] = [];
  for (const l of lines.slice(at + 1)) {
    if (/^#{1,2}\s/.test(l)) break;
    const m = /^\s*-\s+(.*\S)\s*$/.exec(l);
    if (m) out.push(m[1]!);
  }
  return out;
}

/** The ADR's "## Criteria" and "## Concepts"; an ID not of this ADR throws. */
export function parseAdrMandate(id: string, text: string): AdrMandate {
  const criteria = section(text, "Criteria").map((line): AdrCriterion => {
    // J-159: the one test that proves it, a file and a test name in it.
    const one = /^(\S+)\s+(.*?)\s*\[test:\s*(\S+)\s+"(.*)"\]\s*$/.exec(line);
    if (one) {
      if (!new RegExp(`^${id}-C[0-9]{1,3}$`).test(one[1]!)) throw new Error(`${id}: criterion ${one[1]} is not "${id}-C<n>"`);
      return { id: one[1]!, text: one[2]!, tests: [one[3]!], test: { path: one[3]!, name: one[4]! } };
    }
    const m = /^(\S+)\s+(.*?)(?:\s*\[tests:\s*([^\]]*)\])?\s*$/.exec(line)!;
    if (!new RegExp(`^${id}-C[0-9]{1,3}$`).test(m[1]!)) throw new Error(`${id}: criterion ${m[1]} is not "${id}-C<n>"`);
    return { id: m[1]!, text: m[2]!, tests: (m[3] ?? "").split(",").map((x) => x.trim()).filter((x) => x !== "") };
  });
  const concepts = section(text, "Concepts").map((line) => {
    const m = /^(\S+)\s+(.*\S)\s*$/.exec(line)!;
    if (!new RegExp(`^${id}-K[0-9]{1,3}$`).test(m[1]!)) throw new Error(`${id}: concept ${m[1]} is not "${id}-K<n>"`);
    return { id: m[1]!, text: m[2]! };
  });
  return { criteria, concepts };
}

/** What a mandate is made of (kit 0.15.0 mandate_makeup). */
export function makeup(m: AdrMandate): "checkable" | "partly" | "guidance" | "empty" {
  return m.criteria.length > 0 ? (m.concepts.length > 0 ? "partly" : "checkable") : m.concepts.length > 0 ? "guidance" : "empty";
}

/** An ADR with neither criteria nor concepts; a criterion naming no test, or a test path that does not exist. */
export function adrMandateFindings(adrs: readonly { id: string; text: string }[], exists: (path: string) => boolean,
  read?: (path: string) => string | undefined): string[] {
  const out: string[] = [];
  for (const a of adrs) {
    let m: AdrMandate;
    try { m = parseAdrMandate(a.id, a.text); } catch (e) { out.push((e as Error).message); continue; }
    if (makeup(m) === "empty") out.push(`${a.id} has neither criteria nor concepts`);
    for (const c of m.criteria) {
      if (c.tests.length === 0) out.push(`${c.id} names no test that proves it`);
      for (const t of c.tests) if (!exists(t)) out.push(`${c.id} names ${t}, which does not exist`);
      // J-159 (kit 0.19.0): one test per criterion: one file and one test name in it.
      if (c.test === undefined) {
        if (c.tests.length > 0) out.push(`${c.id} names ${c.tests.join(", ")}: one test per criterion; name it as [test: <file> "<test name>"]`);
      } else if (read !== undefined && exists(c.test.path)) {
        const names = testNames(read(c.test.path) ?? "");
        if (!names.includes(c.test.name)) out.push(`${c.id} names "${c.test.name}", which ${c.test.path} does not have: one test per criterion, named exactly`);
      }
    }
  }
  // J-160 (kit 0.19.0 tests_with_many_criteria): a test proves one criterion; a repeated criterion is kept in the one
  // ADR that decides it.
  const byTest = new Map<string, string[]>();
  for (const a of adrs) {
    let m: AdrMandate;
    try { m = parseAdrMandate(a.id, a.text); } catch { continue; }
    for (const c of m.criteria) if (c.test) {
      const k = `${c.test.path} "${c.test.name}"`;
      (byTest.get(k) ?? byTest.set(k, []).get(k)!).push(c.id);
    }
  }
  for (const [t, ids] of byTest) if (ids.length > 1) out.push(`${ids.join(", ")} all name ${t}: one test per criterion; keep the criterion in the ADR that decides it`);
  return out;
}
