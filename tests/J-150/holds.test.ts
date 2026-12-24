// J-150 (ADR-0045; kit 0.16.0 `holds`): a later outcome's "everything else still works" line is served by a criterion
// that holds the earlier mandates, written "[subject: earlier outcomes; serves 3; holds PRD-001]". It has no test of
// its own: it is proven when every live criterion of each held mandate, other than criteria that themselves hold, is
// proven; red when one is not; and a held mandate with no such criterion leaves it unproven.
//   src/planning/criteria.ts splitCriterion reads "holds PRD-n[, …]" (also ADR-n and ER-n IDs) as holds: string[].
//   src/reviewer/reviewer.ts prdCriteria carries holds; src/build-job/product-jobs.ts productStore adds a "holds" edge
//     from the criterion to each held mandate, and throws when it holds its own PRD or one the product does not have.
//   src/proof/tree.ts provenCriterionIds, sourceStatus and src/proof/check.ts proofVerdict read it;
//   src/planning/gaps.ts criterionColours colours it from the held criteria.
// Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { splitCriterion } from "../../src/planning/criteria.ts";
import { prdCriteria } from "../../src/reviewer/reviewer.ts";
import { outcomeLines, parseProductJobs, PRODUCT_CHECKS, productStore, sourceCriteria } from "../../src/build-job/product-jobs.ts";
import { provenCriterionIds, sourceStatus } from "../../src/proof/tree.ts";
import { proofVerdict } from "../../src/proof/check.ts";
import { criterionColours } from "../../src/planning/gaps.ts";

const V1 = `# PRD-001: v1\n\n## Done when\n- It fits\n\n## Criteria\n- PRD-001-C1 Board fits [subject: board; serves 1]\n\n## Jobs\n\n### J-1 Fit\nRequires: none. Anchors: \`src/\`.\nPursues: PRD-001-C1.\n`;
const V2 = (holds: string) => `# PRD-002: v2\n\n## Done when\n- No words\n- Everything else still works\n\n## Criteria\n- PRD-002-C1 No words [subject: words; serves 1]\n- PRD-002-C2 Earlier outcomes still hold [subject: earlier outcomes; serves 2; holds ${holds}]\n\n## Jobs\n\n### J-2 Words\nRequires: none. Anchors: \`src/\`.\nPursues: PRD-002-C1.\n`;
const GRAPH = "# Graph\n\n## Outcomes\n\n| ID | Outcome | Factory outcome |\n|---|---|---|\n| [PRD-001](prd/PRD-001-v1.md) | v1 | outcomes/v1.md |\n| [PRD-002](prd/PRD-002-v2.md) | v2 | outcomes/v2.md |\n\n## Jobs\n\n| Job | Title | Requires | Anchors | Status |\n|---|---|---|---|---|\n| J-1 | Fit |  | `src/` | open |\n| J-2 | Words |  | `src/` | open |\n";
const NOW = new Date(Date.UTC(2026, 11, 24, 12));

async function store(holds: string, results: Record<string, boolean>) {
  const read = (p: string) => (p === "prd/PRD-001-v1.md" ? V1 : p === "prd/PRD-002-v2.md" ? V2(holds) : undefined);
  const s = await productStore(parseProductJobs(GRAPH, read), undefined, { lines: outcomeLines(GRAPH, read), criteria: sourceCriteria(GRAPH, read) });
  for (const [c, passed] of Object.entries(results)) {
    const job = c === "PRD-001-C1" ? "J-1" : "J-2";
    const t = `tests/${job}/a.spec.ts`;
    await s.addNode({ id: t, graph: "exploration", kind: "test", title: t, payload: { job } });
    await s.addEdge({ src: t, dst: job, kind: "proves" });
    await s.addEdge({ src: t, dst: c, kind: "proves" });
    await s.recordEvidence({ testNode: t, checkType: "integration", passed, runAt: new Date(0), commit: "a".repeat(40), runLink: "l", criteria: [c] });
    await s.recordEvidence({ testNode: t, checkType: "type_check", passed: true, runAt: new Date(0), commit: "a".repeat(40), runLink: "l" });
  }
  return s;
}

test("holds is read from a criterion's tag", () => {
  assert.deepEqual(splitCriterion("Earlier outcomes still hold [subject: earlier outcomes; serves 2; holds PRD-001, PRD-003]").holds, ["PRD-001", "PRD-003"]);
  assert.deepEqual(prdCriteria(V2("PRD-001"))[1]!.holds, ["PRD-001"]);
  assert.throws(() => splitCriterion("x [subject: y; holds J-1]"), /holds/);
});

test("a criterion holding an earlier outcome is proven when its criteria are, and serves its line", async () => {
  const s = await store("PRD-001", { "PRD-001-C1": true, "PRD-002-C1": true });
  assert.ok((await provenCriterionIds(s, PRODUCT_CHECKS, NOW)).includes("PRD-002-C2"));
  assert.equal((await sourceStatus(s, PRODUCT_CHECKS, NOW)).get("PRD-002#2"), "met");
  assert.deepEqual(await proofVerdict(s, PRODUCT_CHECKS, NOW), { green: true, summary: [] });
  assert.equal((await criterionColours(s)).get("PRD-002-C2"), "green");
});

test("it is red when a held criterion is red, and the verdict says which mandate", async () => {
  const s = await store("PRD-001", { "PRD-001-C1": false, "PRD-002-C1": true });
  assert.ok(!(await provenCriterionIds(s, PRODUCT_CHECKS, NOW)).includes("PRD-002-C2"));
  assert.equal((await sourceStatus(s, PRODUCT_CHECKS, NOW)).get("PRD-002#2"), "unmet");
  const v = await proofVerdict(s, PRODUCT_CHECKS, NOW);
  assert.ok(v.summary.some((x) => /PRD-002-C2/.test(x) && /PRD-001/.test(x) && !/no test names it/.test(x)));
  assert.equal((await criterionColours(s)).get("PRD-002-C2"), "red");
});

test("holding its own PRD, or one the product does not have, is refused", async () => {
  await assert.rejects(store("PRD-002", {}), /PRD-002-C2.*PRD-002/);
  await assert.rejects(store("PRD-009", {}), /PRD-002-C2.*PRD-009/);
});
