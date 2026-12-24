// J-128 (ADR-0042 point 5 and 6): the graph lists its gaps and overlaps, by code.
//   - a criterion with no test: its job has no proving test (a test proves its job's criteria, J-126);
//   - a test with no criterion: a test node that proves no job in the graph;
//   - two current ADRs that fix the same decision: each ADR may name it on a line "Fixes: <decision>", compared exactly.
import type { GraphStore } from "../store/graph-store.ts";
import { replacedCriteria, undecidedPairs, type CriterionNode, type UndecidedPair } from "./criteria.ts";
import { latestIntegrationRun } from "../proof/proven.ts";
import { heldCriteria } from "../proof/tree.ts";
import type { Evidence } from "../store/graph-store.ts";

export async function criteriaWithoutTests(store: GraphStore): Promise<string[]> {
  const replaced = await replacedCriteria(store as never);
  const out: string[] = [];
  const holders = new Set((await store.listEdges({ kind: "holds" })).map((e) => e.src));
  for (const c of await store.listNodes({ graph: "prd", kind: "criterion" })) {
    if (replaced.has(c.id) || holders.has(c.id)) continue; // J-150: a holding criterion has no test of its own
    const job = String(c.payload?.["job"]);
    // J-135: a criterion by source has no job of its own; a test proves it directly.
    if ((await store.listEdges({ kind: "proves", dst: job })).length === 0 && (await store.listEdges({ kind: "proves", dst: c.id })).length === 0) out.push(c.id);
  }
  return out;
}

export async function testsWithoutCriteria(store: GraphStore): Promise<string[]> {
  const jobs = new Set((await store.listNodes({ graph: "prd", kind: "job" })).map((j) => j.id));
  const out: string[] = [];
  for (const t of await store.listNodes({ graph: "exploration", kind: "test" })) {
    // A mandate's check (J-137) is not a product test; a test that proves a criterion by source (J-135) has one.
    if (t.payload?.["mandate"] !== undefined) continue;
    const proves = await store.listEdges({ kind: "proves", src: t.id });
    if (!proves.some((e) => jobs.has(e.dst) || /-C[0-9]+$/.test(e.dst))) out.push(t.id);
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
    // J-135 records "serves" beside J-133's "derived_from"; a new-shape product has only "serves".
    if ((await store.listEdges({ kind: "derived_from", dst: l.id })).length === 0 && (await store.listEdges({ kind: "serves", dst: l.id })).length === 0) out.push(l.id);
  }
  return out.sort(byLine);
}

export type CriterionColour = "green" | "red" | "untested";
export type LineColour = "green" | "red" | "replaced" | "no-criterion";

/**
 * J-134: each live criterion's colour, over its job's proving test files' latest integration records: the tests
 * naming it (their own results where recorded, else the file's result for a file whose criteria name it).
 */
export async function criterionColours(store: GraphStore): Promise<Map<string, CriterionColour>> {
  const replaced = await replacedCriteria(store as never);
  const runs = new Map<string, Evidence[]>();
  const out = new Map<string, CriterionColour>();
  for (const c of await store.listNodes({ graph: "prd", kind: "criterion" })) {
    if (replaced.has(c.id)) continue;
    if (c.payload?.["job"] === undefined) {
      // J-135: a criterion by source has no job of its own; the tests that prove it decide (src/proof/tree.ts).
      const proving = (await store.listEdges({ kind: "proves", dst: c.id })).map((e) => e.src);
      const results: boolean[] = [];
      for (const t of proving) {
        const run = latestIntegrationRun(await store.listEvidence(t));
        if (!run) continue;
        if (run.tests !== undefined) results.push(...run.tests.filter((x) => x.criteria.includes(c.id)).map((x) => x.passed));
        else results.push(run.passed);
      }
      out.set(c.id, results.length === 0 ? "untested" : results.every((r) => r) ? "green" : "red");
      continue;
    }
    const job = String(c.payload?.["job"]);
    if (!runs.has(job)) {
      const latest: Evidence[] = [];
      for (const e of await store.listEdges({ kind: "proves", dst: job })) {
        if ((await store.getNode(e.src))?.status === "superseded") continue;
        const run = latestIntegrationRun(await store.listEvidence(e.src));
        if (run) latest.push(run);
      }
      runs.set(job, latest);
    }
    const results: boolean[] = [];
    for (const run of runs.get(job)!) {
      if (run.tests !== undefined) results.push(...run.tests.filter((t) => t.criteria.includes(c.id)).map((t) => t.passed));
      else if (run.criteria?.includes(c.id)) results.push(run.passed);
    }
    out.set(c.id, results.length === 0 ? "untested" : results.every((r) => r) ? "green" : "red");
  }
  // J-150: a criterion holding earlier mandates takes its colour from theirs: red if one is red, else untested if one
  // is untested or a held mandate has none, else green.
  for (const [holder, held] of await heldCriteria(store)) {
    if (replaced.has(holder)) continue;
    const colours = [...held.values()].flatMap((cs) => (cs.length === 0 ? ["untested" as const] : cs.map((x) => out.get(x) ?? "untested")));
    out.set(holder, colours.includes("red") ? "red" : colours.includes("untested") ? "untested" : "green");
  }
  return out;
}

/** Live criteria that are not green (J-133, as J-134 colours them). */
export async function criteriaWithoutPassingTests(store: GraphStore): Promise<string[]> {
  return [...(await criterionColours(store))].filter(([, colour]) => colour !== "green").map(([id]) => id);
}

/** J-134: each outcome line's colour, from the live criteria serving it. */
export async function lineColours(store: GraphStore): Promise<Map<string, LineColour>> {
  const colours = await criterionColours(store);
  const out = new Map<string, LineColour>();
  const lines = (await store.listNodes({ graph: "prd", kind: "outcome-line" })).map((l) => l.id).sort(byLine);
  for (const l of lines) {
    const serving = [...new Set([...(await store.listEdges({ kind: "derived_from", dst: l })), ...(await store.listEdges({ kind: "serves", dst: l }))].map((e) => e.src))];
    const live = serving.filter((c) => colours.has(c));
    out.set(l, serving.length === 0 ? "no-criterion" : live.length === 0 ? "replaced" : live.every((c) => colours.get(c) === "green") ? "green" : "red");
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
