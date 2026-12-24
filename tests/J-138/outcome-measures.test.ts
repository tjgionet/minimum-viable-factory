// J-138 (ADR-0045 point 8, ADR-0047 point 6; kit 0.15.0 section 14): measures per met outcome as well as per job.
//   src/measure/outcome-measures.ts
//     outcomeMeasures(store, requiredChecks, now) -> { outcome, jobs, createdAt, metAt, leadTimeHours }[] for every
//       outcome: its work is the jobs pursuing the criteria serving its lines; it was created when the first of them
//       was; it was met when the latest evidence of its live criteria was recorded, if it is met now (else null).
//     outcomeWorkflowOutcomes(store, requiredChecks, periodStart, periodEnd) -> { met, leadTimeHours, perWeek,
//       costPerMet }: WO1, WO2 and WO5 per met outcome.
//   src/measure/product-measures-cli.ts prints both, and lead time per delivered job from the jobs' creation.
// Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { outcomeMeasures, outcomeWorkflowOutcomes } from "../../src/measure/outcome-measures.ts";
import { outcomeLines, parseProductJobs, PRODUCT_CHECKS, productStore, sourceCriteria } from "../../src/build-job/product-jobs.ts";

const PRD = "# PRD-009: v9\n\n## Done when\n- It fits\n- Nothing to read\n\n## Criteria\n- PRD-009-C1 Board fits [subject: board; serves 1]\n- PRD-009-C2 No words [subject: words; serves 2]\n\n## Jobs\n\n### J-50 Fit\nRequires: none. Anchors: `src/`.\nPursues: PRD-009-C1.\n\n### J-51 Words\nRequires: none. Anchors: `src/`.\nPursues: PRD-009-C2.\n";
const GRAPH = "# Graph\n\n## Outcomes\n\n| ID | Outcome | Factory outcome |\n|---|---|---|\n| [PRD-009](prd/PRD-009-v9.md) | v9 | outcomes/v9.md |\n\n## Jobs\n\n| Job | Title | Requires | Anchors | Status |\n|---|---|---|---|---|\n| J-50 | Fit |  | `src/` | open |\n| J-51 | Words |  | `src/` | open |\n";
const read = (p: string) => (p === "prd/PRD-009-v9.md" ? PRD : undefined);
const at = (h: number) => new Date(Date.UTC(2026, 11, 24, h));

async function store(c2Passes: boolean) {
  const s = await productStore(parseProductJobs(GRAPH, read), undefined, {
    lines: outcomeLines(GRAPH, read), criteria: sourceCriteria(GRAPH, read),
    createdAt: new Map([["J-50", at(0).toISOString()], ["J-51", at(1).toISOString()]]),
  });
  for (const [c, job, passed, h] of [["PRD-009-C1", "J-50", true, 4], ["PRD-009-C2", "J-51", c2Passes, 6]] as const) {
    const t = `tests/${job}/a.spec.ts`;
    await s.addNode({ id: t, graph: "exploration", kind: "test", title: t, payload: { job } });
    await s.addEdge({ src: t, dst: job, kind: "proves" });
    await s.addEdge({ src: t, dst: c, kind: "proves" });
    await s.recordEvidence({ testNode: t, checkType: "integration", passed, runAt: at(h), commit: "a".repeat(40), runLink: "l", criteria: [c] });
    await s.recordEvidence({ testNode: t, checkType: "type_check", passed: true, runAt: at(h), commit: "a".repeat(40), runLink: "l" });
  }
  return s;
}

test("an outcome is met when its last live criterion's evidence is recorded, counted from its first job's creation", async () => {
  const met = await outcomeMeasures(await store(true), PRODUCT_CHECKS, at(12));
  assert.deepEqual(met, [{ outcome: "PRD-009", jobs: 2, createdAt: at(0).toISOString(), metAt: at(6).toISOString(), leadTimeHours: 6 }]);
  const unmet = await outcomeMeasures(await store(false), PRODUCT_CHECKS, at(12));
  assert.equal(unmet[0]!.metAt, null);
  assert.equal(unmet[0]!.leadTimeHours, null);
});

test("workflow outcomes per met outcome for a period", async () => {
  const w = await outcomeWorkflowOutcomes(await store(true), PRODUCT_CHECKS, new Date(Date.UTC(2026, 11, 17, 12)), at(12));
  assert.equal(w.met, 1);
  assert.equal(w.leadTimeHours, 6);
  assert.equal(w.perWeek, 1);
  assert.equal(w.costPerMet, 0, "no runs recorded");
});

test("the product status prints measures per outcome, and per delivered job from the jobs' creation", () => {
  const cli = readFileSync(new URL("../../src/measure/product-measures-cli.ts", import.meta.url), "utf8");
  assert.match(cli, /outcomeWorkflowOutcomes\(/);
  assert.match(cli, /jobsCreatedAt\(/);
});
