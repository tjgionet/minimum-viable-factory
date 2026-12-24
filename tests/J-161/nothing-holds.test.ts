// J-161 (ADR-0045, ADR-0047 point 5; kit 0.20.0): the owner, 2026-12-24: "Nothing should hold another." A product
// criterion no longer inherits enterprise mandates: each mandate is proven through its own criteria and reported as
// itself by the proof check, so an unmet mandate is one red item, not a red mark on every product criterion.
//   src/build-job/product-jobs.ts productStore adds no "inherits" edge; src/proof/tree.ts provenCriterionIds is the
//   tested criteria; src/proof/check.ts proofVerdict still lists an unmet or unserved mandate; KIT_VERSION 0.20.0 or later.
// Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { outcomeLines, parseProductJobs, PRODUCT_CHECKS, productStore, sourceCriteria } from "../../src/build-job/product-jobs.ts";
import { provenCriterionIds } from "../../src/proof/tree.ts";
import { proofVerdict } from "../../src/proof/check.ts";
import { KIT_VERSION } from "../../src/consistency/repo.ts";

const PRD = "# PRD-009: v9\n\n## Done when\n- It fits\n\n## Criteria\n- PRD-009-C1 Board fits [subject: board; serves 1]\n\n## Jobs\n\n### J-50 Fit\nRequires: none. Anchors: `src/`.\nPursues: PRD-009-C1.\n";
const GRAPH = "# Graph\n\n## Outcomes\n\n| ID | Outcome | Factory outcome |\n|---|---|---|\n| [PRD-009](prd/PRD-009-v9.md) | v9 | outcomes/v9.md |\n\n## Jobs\n\n| Job | Title | Requires | Anchors | Status |\n|---|---|---|---|---|\n| J-50 | Fit |  | `src/` | open |\n";
const NOW = new Date(Date.UTC(2026, 11, 24, 12));
const MANDATE = { id: "ER-001", title: "No secrets", status: "in-force", scope: "every-job", criteria: [{ id: "ER-001-C1", text: "No secret in the repository", check: "no-secrets" }], concepts: [] } as never;

test("an unmet mandate is its own red item, and holds no product criterion back", async () => {
  const read = (p: string) => (p === "prd/PRD-009-v9.md" ? PRD : undefined);
  const s = await productStore(parseProductJobs(GRAPH, read), undefined, { lines: outcomeLines(GRAPH, read), criteria: sourceCriteria(GRAPH, read), mandates: [MANDATE] });
  assert.deepEqual(await s.listEdges({ kind: "inherits" }), []);
  const t = "tests/J-50/a.spec.ts";
  await s.addNode({ id: t, graph: "exploration", kind: "test", title: t, payload: { job: "J-50" } });
  await s.addEdge({ src: t, dst: "PRD-009-C1", kind: "proves" });
  for (const checkType of ["integration", "type_check"] as const) await s.recordEvidence({ testNode: t, checkType, passed: true, runAt: new Date(0), commit: "a".repeat(40), runLink: "l", ...(checkType === "integration" ? { criteria: ["PRD-009-C1"] } : {}) });
  const leak = "enterprise/ER-001";
  await s.addNode({ id: leak, graph: "exploration", kind: "test", title: leak, payload: {} });
  await s.addEdge({ src: leak, dst: "ER-001-C1", kind: "proves" });
  await s.recordEvidence({ testNode: leak, checkType: "static", passed: false, runAt: new Date(0), commit: "a".repeat(40), runLink: "l" });
  assert.ok((await provenCriterionIds(s, PRODUCT_CHECKS, NOW)).includes("PRD-009-C1"), "the product criterion stays proven");
  const v = await proofVerdict(s, PRODUCT_CHECKS, NOW);
  assert.equal(v.green, false);
  assert.ok(v.summary.some((x) => /ER-001 is unmet/.test(x)), v.summary.join("\n"));
  assert.ok(!v.summary.some((x) => /PRD-009-C1/.test(x)));
});

test("the factory follows kit 0.20.0 or later", () => {
  const [major, minor] = KIT_VERSION.split(".").map(Number) as [number, number];
  assert.ok(major > 0 || minor >= 20, `kit ${KIT_VERSION} is older than 0.20.0`);
});
