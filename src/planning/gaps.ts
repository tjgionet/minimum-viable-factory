// J-128 (ADR-0042 point 5 and 6): the graph lists its gaps and overlaps, by code.
//   - a criterion with no test: its job has no proving test (a test proves its job's criteria, J-126);
//   - a test with no criterion: a test node that proves no job in the graph;
//   - two current ADRs that fix the same decision: each ADR may name it on a line "Fixes: <decision>", compared exactly.
import type { GraphStore } from "../store/graph-store.ts";
import { replacedCriteria, undecidedPairs, type CriterionNode, type UndecidedPair } from "./criteria.ts";
import { latestIntegrationRun } from "../proof/proven.ts";

export async function criteriaWithoutTests(store: GraphStore): Promise<string[]> {
  const replaced = await replacedCriteria(store as never);
  const out: string[] = [];
  for (const c of await store.listNodes({ graph: "prd", kind: "criterion" })) {
    if (replaced.has(c.id)) continue;
    const job = String(c.payload?.["job"]);
    if ((await store.listEdges({ kind: "proves", dst: job })).length === 0) out.push(c.id);
  }
  return out;
}

export async function testsWithoutCriteria(store: GraphStore): Promise<string[]> {
  const jobs = new Set((await store.listNodes({ graph: "prd", kind: "job" })).map((j) => j.id));
  const out: string[] = [];
  for (const t of await store.listNodes({ graph: "exploration", kind: "test" })) {
    const proves = await store.listEdges({ kind: "proves", src: t.id });
    if (!proves.some((e) => jobs.has(e.dst))) out.push(t.id);
  }
  return out;
}

/** J-129 (ADR-0042 point 3): the product's undecided same-subject pairs, from its criterion nodes. */
export async function undecidedPairsIn(store: GraphStore): Promise<UndecidedPair[]> {
  const replaced = await replacedCriteria(store as never);
  const strings = (x: unknown) => (Array.isArray(x) ? x.filter((v): v is string => typeof v === "string") : undefined);
  const nodes: CriterionNode[] = (await store.listNodes({ graph: "prd", kind: "criterion" })).map((n) => {
    const p = n.payload ?? {};
    const subject = typeof p["subject"] === "string" ? p["subject"] : undefined;
    const replaces = strings(p["replaces"]), refines = strings(p["refines"]), unrelated = strings(p["unrelated"]);
    return { id: n.id, job: String(p["job"]), text: String(p["text"] ?? ""), ...(subject ? { subject } : {}), ...(replaces ? { replaces } : {}), ...(refines ? { refines } : {}), ...(unrelated ? { unrelated } : {}) };
  });
  return undecidedPairs(nodes, replaced);
}

/** The decision an ADR says it fixes, from its "Fixes:" line, lowercased; undefined if it has none. */
export function adrFixes(text: string): string | undefined {
  const m = /^Fixes:\s*(.+?)\s*$/m.exec(text);
  return m ? m[1]!.toLowerCase() : undefined;
}

/** Groups of current ADRs (file names) that fix the same decision. */
export function adrOverlaps(adrs: readonly { file: string; text: string }[]): string[][] {
  const by = new Map<string, string[]>();
  for (const a of adrs) {
    const d = adrFixes(a.text);
    if (d === undefined) continue;
    by.set(d, [...(by.get(d) ?? []), a.file]);
  }
  return [...by.values()].filter((g) => g.length > 1).map((g) => g.sort());
}

// J-133 (ADR-0042 points 1 and 5): the gaps of the tree outcome line -> criterion -> test -> evidence.

/** Outcome lines no criterion serves. A line whose every criterion was replaced was answered by a later outcome. */
export async function linesWithoutCriteria(store: GraphStore): Promise<string[]> {
  const out: string[] = [];
  for (const l of await store.listNodes({ graph: "prd", kind: "outcome-line" })) {
    if ((await store.listEdges({ kind: "derived_from", dst: l.id })).length === 0) out.push(l.id);
  }
  return out.sort(byLine);
}

/** Live criteria no proving test of their job names in a passing latest integration run. */
export async function criteriaWithoutPassingTests(store: GraphStore): Promise<string[]> {
  const replaced = await replacedCriteria(store as never);
  const out: string[] = [];
  for (const c of await store.listNodes({ graph: "prd", kind: "criterion" })) {
    if (replaced.has(c.id)) continue;
    const job = String(c.payload?.["job"]);
    let ok = false;
    for (const e of await store.listEdges({ kind: "proves", dst: job })) {
      if ((await store.getNode(e.src))?.status === "superseded") continue;
      const run = latestIntegrationRun(await store.listEvidence(e.src));
      if (run?.passed && run.criteria?.includes(c.id)) { ok = true; break; }
    }
    if (!ok) out.push(c.id);
  }
  return out;
}

/** Test files on main whose latest integration record names no criterion, or was recorded before J-133. */
export async function testsNamingNoCriterion(store: GraphStore): Promise<string[]> {
  const out: string[] = [];
  for (const t of await store.listNodes({ graph: "exploration", kind: "test" })) {
    if (t.status === "superseded") continue;
    const run = latestIntegrationRun(await store.listEvidence(t.id));
    if (run !== undefined && (run.criteria === undefined || run.criteria.length === 0)) out.push(t.id);
  }
  return out.sort();
}

const byLine = (a: string, b: string) => {
  const [pa, na] = a.split("#"), [pb, nb] = b.split("#");
  return pa! < pb! ? -1 : pa! > pb! ? 1 : Number(na) - Number(nb);
};
