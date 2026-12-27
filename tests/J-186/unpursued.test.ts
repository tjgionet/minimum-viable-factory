// J-186 (ADR-0050 point 5; kit 0.21.0 unpursued_criteria): what is not proven and that no job covers is listed.
//   src/planning/unpursued.ts  unpursuedCriteria(store, requiredChecks, now, waived?) -> [{ id, text, mandate? }]: the
//     product's live criteria that are not proven and that no job in its graph pursues, then those of unmet mandates.
//   src/console/status.ts      FactoryStatus.unpursued; renderStatus lists each as data-unpursued="<id>".
// No network calls. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { renderStatus, statusFromRecords } from "../../src/console/status.ts";
import { productStore, type ProductJob } from "../../src/build-job/product-jobs.ts";
import { unpursuedCriteria } from "../../src/planning/unpursued.ts";
import type { CheckType, GraphStore } from "../../src/store/graph-store.ts";

const CHECKS: CheckType[] = ["integration"];
const NOW = new Date("2026-12-26T18:00:00Z");
const JOB: ProductJob = { id: "J-1", title: "Play", requires: [], anchors: ["src/"], criteria: ["one"], pursues: ["PRD-001-C1"] };
const criteria = [
  { id: "PRD-001-C1", text: "one", prd: "PRD-001" }, { id: "PRD-001-C2", text: "two", prd: "PRD-001" },
  { id: "PRD-001-C3", text: "three", prd: "PRD-001" }, { id: "PRD-001-C4", text: "four", prd: "PRD-001", replaces: ["PRD-001-C3"] },
];
const ER = { id: "ER-001", title: "No secrets", status: "in-force", scope: "all", criteria: [{ id: "ER-001-C1", text: "no secret", check: "no-secrets" }], concepts: [] } as any;
const pass = async (s: GraphStore, criterion: string, checkType: CheckType, passed: boolean) => {
  const t = `tests/${criterion}/a.test.ts`;
  await s.addNode({ id: t, graph: "exploration", kind: "test", title: t });
  await s.addEdge({ src: t, dst: criterion, kind: "proves" });
  await s.recordEvidence({ testNode: t, checkType, passed, runAt: NOW });
};

test("a criterion no job pursues is listed until it is proven; one pursued or replaced is not", async () => {
  const s = await productStore([JOB], undefined, { criteria });
  assert.deepEqual((await unpursuedCriteria(s, CHECKS, NOW)).map((c) => c.id), ["PRD-001-C2", "PRD-001-C3", "PRD-001-C4"], "C3 is replaced only once the owner says so");
  await s.addEdge({ src: "PRD-001-C4", dst: "PRD-001-C3", kind: "supersedes" });
  assert.deepEqual(await unpursuedCriteria(s, CHECKS, NOW), [{ id: "PRD-001-C2", text: "two" }, { id: "PRD-001-C4", text: "four" }]);
  await pass(s, "PRD-001-C2", "integration", true);
  assert.deepEqual((await unpursuedCriteria(s, CHECKS, NOW)).map((c) => c.id), ["PRD-001-C4"]);
});

test("a criterion of an unmet mandate is listed with its mandate, and not once that is waived", async () => {
  const s = await productStore([JOB], undefined, { criteria: criteria.slice(0, 1), mandates: [ER] });
  await pass(s, "ER-001-C1", "static", false);
  assert.deepEqual(await unpursuedCriteria(s, CHECKS, NOW), [{ id: "ER-001-C1", text: "no secret", mandate: "ER-001" }]);
  assert.deepEqual(await unpursuedCriteria(s, CHECKS, NOW, new Set(["ER-001"])), []);
});

test("the status page lists them, escaped, and says nothing when there are none", async () => {
  const prd = (extra: string) => `# PRD-001: v1\n\n## Done when\n- It plays\n\n## Criteria\n\n- PRD-001-C1 one [serves 1]\n${extra}\n## Jobs\n\n### J-1 Play\nRequires: none. Anchors: \`src/\`.\nPursues: PRD-001-C1\n`;
  const graph = "# Graph\n\n## Outcomes\n\n| ID | Outcome | Factory outcome |\n|---|---|---|\n| [PRD-001](prd/PRD-001-v1.md) | v1 | outcomes/v1.md |\n\n## Jobs\n\n| Job | Title | Requires | Anchors | Status |\n|---|---|---|---|---|\n| J-1 | Play |  | `src/` | open |\n";
  const page = async (extra: string) => renderStatus(await statusFromRecords({
    stateFile: async () => undefined, actionsRuns: async () => [], productFile: async (p) => (p === "graph.md" ? graph : p === "prd/PRD-001-v1.md" ? prd(extra) : undefined),
  }, { repository: "acme/game", requiredChecks: CHECKS, now: NOW }));
  const html = await page("- PRD-001-C2 a <b>bold</b> rule [serves 1]\n");
  assert.deepEqual([...html.matchAll(/data-unpursued="([^"]+)"/g)].map((m) => m[1]), ["PRD-001-C2"]);
  assert.ok(!html.includes("<b>bold"));
  assert.ok(!(await page("")).includes("no job covers"));
});
