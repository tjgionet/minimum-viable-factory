// J-148 (ADR-0047 points 2, 3 and 6): nothing records whether a job is proven. The frontier holds jobs not yet
// delivered, and delivered jobs whose work no longer holds (a follow-up); `requires` is met by delivery; measures count
// delivered jobs; the factory's graph.md records deliveries, not proof.
//   src/coordinator/frontier.ts frontierJobs: as above; nothing is written.
//   src/consistency/deferrals.ts factoryProvenCount counts rows whose Status starts with "delivered" (or, before the
//     change, "proven").
//   src/measure/deliveries.ts deliveryMeasures(store, requiredChecks, periodStart, periodEnd) ->
//     { delivered, leadTimeHours (median, creation to final delivery), perWeek, costPerDelivered }.
// Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { frontierJobs } from "../../src/coordinator/frontier.ts";
import { factoryProvenCount } from "../../src/consistency/deferrals.ts";
import { deliveryMeasures } from "../../src/measure/deliveries.ts";
import { recordDelivery } from "../../src/store/deliveries.ts";
import { parseProductJobs, PRODUCT_CHECKS, productStore } from "../../src/build-job/product-jobs.ts";

const PRD = "# PRD-001: v1\n\n## Done when\n- It plays\n\n## Jobs\n\n### J-1 Play\nRequires: none. Anchors: `src/`.\n\n- It plays\n\n### J-2 Fix\nRequires: J-1. Anchors: `src/`.\n\n- It is fixed\n\n### J-3 Next\nRequires: none. Anchors: `src/`.\n\n- It goes on\n";
const GRAPH = "# Graph\n\n## Outcomes\n\n| ID | Outcome | Factory outcome |\n|---|---|---|\n| [PRD-001](prd/PRD-001-v1.md) | v1 | outcomes/v1.md |\n\n## Jobs\n\n| Job | Title | Requires | Anchors | Status |\n|---|---|---|---|---|\n| J-1 | Play |  | `src/` | open |\n| J-2 | Fix | J-1 | `src/` | open |\n| J-3 | Next |  | `src/` | open |\n";
const read = (p: string) => (p === "prd/PRD-001-v1.md" ? PRD : undefined);
const NOW = new Date(Date.UTC(2026, 11, 24, 12));
const at = (h: number) => new Date(Date.UTC(2026, 11, 24, h));

async function store(runs: { job: string; integration: boolean[]; typecheck?: boolean }[]) {
  const s = await productStore(parseProductJobs(GRAPH, read), undefined, { createdAt: new Map([["J-1", at(0).toISOString()], ["J-3", at(2).toISOString()]]) });
  for (const r of runs) {
    const t = `tests/${r.job}/a.spec.ts`;
    await s.addNode({ id: t, graph: "exploration", kind: "test", title: t, payload: { job: r.job } });
    await s.addEdge({ src: t, dst: r.job, kind: "proves" });
    r.integration.forEach(async (passed, i) => s.recordEvidence({ testNode: t, checkType: "integration", passed, runAt: at(i + 1), commit: "a".repeat(40), runLink: "l" }));
    await s.recordEvidence({ testNode: t, checkType: "type_check", passed: r.typecheck ?? true, runAt: at(1), commit: "a".repeat(40), runLink: "l" });
  }
  return s;
}

test("the frontier holds jobs not yet delivered, and delivered jobs whose work no longer holds", async () => {
  const testsFirst = await store([{ job: "J-1", integration: [false] }]);
  assert.deepEqual((await frontierJobs(testsFirst, PRODUCT_CHECKS, NOW)).sort(), ["J-1", "J-3"], "tests merged, code to come: not delivered");
  const done = await store([{ job: "J-1", integration: [true] }]);
  assert.deepEqual((await frontierJobs(done, PRODUCT_CHECKS, NOW)).sort(), ["J-2", "J-3"], "J-1 delivered and holding; its requirer is next");
  const broken = await store([{ job: "J-1", integration: [true, false] }]);
  const f = await frontierJobs(broken, PRODUCT_CHECKS, NOW);
  assert.ok(f.includes("J-1"), "a delivered job whose tests broke comes back as a follow-up");
  assert.equal(f[0], "J-1", "red on main ranks first");
  assert.ok(f.includes("J-2"), "requires is met by delivery");
});

test("measures count delivered jobs: lead time from creation to final delivery, per week, cost per delivery", async () => {
  const s = await store([]);
  await recordDelivery(s, { job: "J-1", pr: "https://github.com/o/p/pull/2", stage: "implementation", mergedAt: at(6) });
  await recordDelivery(s, { job: "J-3", pr: "https://github.com/o/p/pull/4", stage: "implementation", mergedAt: at(10) });
  await recordDelivery(s, { job: "J-2", pr: "https://github.com/o/p/pull/3", stage: "tests", mergedAt: at(7) });
  const m = await deliveryMeasures(s, PRODUCT_CHECKS, new Date(Date.UTC(2026, 11, 17, 12)), NOW);
  assert.equal(m.delivered, 2);
  assert.equal(m.leadTimeHours, 7, "median of 6 and 8 hours");
  assert.equal(m.perWeek, 2);
});

test("the factory's graph.md records deliveries, not proof", () => {
  const graph = readFileSync(new URL("../../graph.md", import.meta.url), "utf8");
  const jobsSection = graph.slice(graph.indexOf("## Jobs"), graph.indexOf("## ", graph.indexOf("## Jobs") + 5));
  assert.doesNotMatch(jobsSection, /\|\s*proven\b/, "no job row says proven");
  assert.ok(factoryProvenCount(graph) > 40, "the deferral count reads delivered rows");
  assert.equal(factoryProvenCount("## Jobs\n\n| Job | Title | Requires | Constrained by | Status |\n|---|---|---|---|---|\n| J-1 | a |  | x | delivered ([#1](u)) |\n| J-2 | b |  | x | proven ([#2](u)) |\n| J-3 | c |  | x | open |\n"), 2);
});
