// J-155 (ADR-0045; kit 0.19.0 redundant_criterion_tests, tests_with_many_criteria): one test per criterion, the
// minimal covering set. Lists each live criterion proven by more than one live test, and each test naming more than
// one criterion, from each test file's latest integration record (its per-test names), or the file itself when the
// record has none. Tests: tests/J-155.
import type { Evidence, GraphStore } from "../store/graph-store.ts";
import { replacedCriteria } from "../planning/criteria.ts";
import { latestIntegrationRun } from "./proven.ts";

export async function oneTestFindings(store: GraphStore): Promise<string[]> {
  const replaced = await replacedCriteria(store as never);
  const live = new Set<string>();
  for (const g of ["prd", "enterprise", "adr"] as const) {
    for (const c of await store.listNodes({ graph: g, kind: "criterion" })) if (!replaced.has(c.id) && c.status !== "superseded") live.add(c.id);
  }
  const byCriterion = new Map<string, string[]>();
  const many: string[] = [];
  for (const t of await store.listNodes({ graph: "exploration", kind: "test" })) {
    if (t.status === "superseded") continue;
    const run: Evidence | undefined = latestIntegrationRun(await store.listEvidence(t.id));
    const named = run?.tests !== undefined
      ? run.tests.map((x) => ({ name: `${t.id}: "${x.name}"`, criteria: [...new Set(x.criteria)].filter((c) => live.has(c)) }))
      : [{ name: t.id, criteria: (await store.listEdges({ kind: "proves", src: t.id })).map((e) => e.dst).filter((c) => live.has(c)) }];
    for (const n of named) {
      if (n.criteria.length > 1) many.push(`${n.name} names ${n.criteria.length} criteria (${n.criteria.join(", ")}); one test per criterion`);
      for (const c of n.criteria) (byCriterion.get(c) ?? byCriterion.set(c, []).get(c)!).push(n.name);
    }
  }
  const out: string[] = [];
  for (const [c, tests] of [...byCriterion].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    if (tests.length > 1) out.push(`${c} has ${tests.length} tests; one test per criterion, its cases as a table: ${tests.slice(0, 4).join("; ")}${tests.length > 4 ? "; …" : ""}`);
  }
  return [...out, ...many.sort()];
}
