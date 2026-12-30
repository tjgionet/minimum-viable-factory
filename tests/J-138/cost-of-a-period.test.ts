// J-138 (ADR-0045 point 8; kit section 14, WO5): what an outcome cost, in the month it was met and no other. Found by breaking the
// code on purpose (PRD-008): the first test had no run in it, so it passed with every cost left out and with every month counted.
// No network. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { outcomeWorkflowOutcomes } from "../../src/measure/outcome-measures.ts";
import { outcomeLines, parseProductJobs, PRODUCT_CHECKS, productStore, sourceCriteria } from "../../src/build-job/product-jobs.ts";

const PRD = "# PRD-009: v9\n\n## Done when\n- It fits\n- Nothing to read\n\n## Criteria\n- PRD-009-C1 Board fits [subject: board; serves 1]\n- PRD-009-C2 No words [subject: words; serves 2]\n\n## Jobs\n\n### J-50 Fit\nRequires: none. Anchors: `src/`.\nPursues: PRD-009-C1.\n\n### J-51 Words\nRequires: none. Anchors: `src/`.\nPursues: PRD-009-C2.\n";
const GRAPH = "# Graph\n\n## Outcomes\n\n| ID | Outcome | Factory outcome |\n|---|---|---|\n| [PRD-009](prd/PRD-009-v9.md) | v9 | outcomes/v9.md |\n\n## Jobs\n\n| Job | Title | Requires | Anchors | Status |\n|---|---|---|---|---|\n| J-50 | Fit |  | `src/` | open |\n| J-51 | Words |  | `src/` | open |\n";
const read = (p: string) => (p === "prd/PRD-009-v9.md" ? PRD : undefined);
const at = (h: number) => new Date(Date.UTC(2026, 11, 24, h));
const day = (d: number) => new Date(Date.UTC(2026, 11, d, 5));

async function store() {
  const s = await productStore(parseProductJobs(GRAPH, read), undefined, {
    lines: outcomeLines(GRAPH, read), criteria: sourceCriteria(GRAPH, read),
    createdAt: new Map([["J-50", at(0).toISOString()], ["J-51", at(1).toISOString()]]),
  });
  for (const [c, job, passed, h] of [["PRD-009-C1", "J-50", true, 4], ["PRD-009-C2", "J-51", true, 6]] as const) {
    const t = `tests/${job}/a.spec.ts`;
    await s.addNode({ id: t, graph: "exploration", kind: "test", title: t, payload: { job } });
    await s.addEdge({ src: t, dst: job, kind: "proves" });
    await s.addEdge({ src: t, dst: c, kind: "proves" });
    await s.recordEvidence({ testNode: t, checkType: "integration", passed, runAt: at(h), commit: "a".repeat(40), runLink: "l", criteria: [c] });
    await s.recordEvidence({ testNode: t, checkType: "type_check", passed: true, runAt: at(h), commit: "a".repeat(40), runLink: "l" });
  }
  for (const [n, startedAt, costUsd] of [[1, day(23), 0.5], [2, day(24), 0.25], [3, day(10), 40], [4, day(31), 70]] as const) {
    await s.recordRun({ runId: `${n}#tests`, startedAt, endedAt: startedAt, endedBy: "frontier-empty", usage: { calls: 1, tokens: 1, costUsd }, caps: { calls: 9, tokens: 9, deadline: startedAt } });
  }
  return s;
}

test("an outcome's cost is what the runs of its period cost, and an outcome met in another period is not counted", async () => {
  const s = await store(), period = (from: number, to: number) => outcomeWorkflowOutcomes(s, PRODUCT_CHECKS, day(from), day(to));
  const met = await period(20, 27);
  assert.deepEqual([met.met, met.costPerMet, met.perWeek], [1, 0.75, 1]);
  const before = await period(8, 15);
  assert.deepEqual([before.met, before.costPerMet, before.leadTimeHours], [0, null, null], "its evidence came later");
  const later = await period(25, 32);
  assert.deepEqual([later.met, later.costPerMet], [0, null], "it was met before this period began");
});
