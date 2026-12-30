// J-125 (ADR-0041): the facts the test-change rules read, from a product's records and its type check, by code.
import { replacedCriteria } from "../planning/criteria.ts";
import { randomUUID } from "node:crypto";
import type { CheckType, GraphStore } from "../store/graph-store.ts";
import { latestIntegrationRun, provenJobIds } from "../proof/proven.ts";
import { randomFailures } from "../store/random-failures.ts";
import type { TestChangeFacts, TestChangeRule } from "./test-change.ts";

/** Test files with a type error in the file itself: any error but "cannot find module" (TS2307), whose module may not exist yet. */
export function ownTypeErrors(typecheckText: string): Set<string> {
  const out = new Set<string>();
  for (const line of typecheckText.split("\n")) {
    const m = /^(tests\/[^(\s]+)\([0-9]+,[0-9]+\): error TS([0-9]+)/.exec(line);
    if (m && m[2] !== "2307") out.add(m[1]!);
  }
  return out;
}

export async function testChangeFacts(store: GraphStore, o: { prds: readonly string[]; requiredChecks: readonly CheckType[]; now: Date; typecheckText?: string }): Promise<TestChangeFacts> {
  const proven = new Set(await provenJobIds(store, o.requiredChecks, o.now));
  const everPassed = new Set<string>();
  const flaky = new Set<string>();
  for (const job of await store.listNodes({ graph: "prd", kind: "job" })) {
    for (const e of await store.listEdges({ kind: "proves", dst: job.id })) {
      const runs = await store.listEvidence(e.src);
      if (runs.some((r) => r.passed)) everPassed.add(job.id);
      const seen = new Map<string, Set<boolean>>();
      for (const r of runs) {
        const k = `${r.commit}:${r.checkType}`;
        if (!seen.has(k)) seen.set(k, new Set());
        seen.get(k)!.add(r.passed);
      }
      if ([...seen.values()].some((s) => s.size === 2)) flaky.add(e.src);
    }
  }
  for (const f of await randomFailures(store)) flaky.add(f.file); // J-251
  const replaced = await replacedCriteria(store as never);
  const replacedJobs = new Set([...replaced].map((c) => c.split("#")[0]!));
  const criterionTests: { path: string; criterion: string }[] = [];
  for (const t of await store.listNodes({ graph: "exploration", kind: "test" })) {
    if (t.status === "superseded") continue;
    for (const x of latestIntegrationRun(await store.listEvidence(t.id))?.tests ?? []) for (const criterion of new Set(x.criteria)) if (!replaced.has(criterion)) criterionTests.push({ path: t.id, criterion });
  }
  return { prds: o.prds, proven, everPassed, typeErrors: ownTypeErrors(o.typecheckText ?? ""), flaky, replacedJobs, criterionTests };
}

export const TEST_CHANGE_RECORD = "test-change";

/** Records a merged test change with the rule and evidence for each file (ADR-0041 point 5). */
export async function recordTestChange(store: GraphStore, c: { pr: string; commit: string; rules: readonly { path: string; rule: TestChangeRule; evidence: string }[]; at: Date }): Promise<string> {
  const id = randomUUID();
  await store.addNode({ id, graph: "exploration", kind: TEST_CHANGE_RECORD, title: `test change ${c.pr}`, payload: { pr: c.pr, commit: c.commit, rules: c.rules.map((r) => ({ ...r })), at: c.at.toISOString() } });
  return id;
}
