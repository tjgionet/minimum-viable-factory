// J-154 (ADR-0045; kit 0.18.0): the owner, 2026-12-24: "a criterion passes when all associated tests pass." Every
// live test that proves a criterion must have a latest run of every required check that passes; a test with no run of
// a required check has not passed it (before, it was ignored). A failing test fails it; a superseded test does not
// count; a criterion with no test is not proven.
//   src/proof/tree.ts testedCriterionIds (through provenCriterionIds); src/consistency/repo.ts KIT_VERSION 0.18.0 or later.
// Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { outcomeLines, parseProductJobs, PRODUCT_CHECKS, productStore, sourceCriteria } from "../../src/build-job/product-jobs.ts";
import { provenCriterionIds } from "../../src/proof/tree.ts";
import { KIT_VERSION } from "../../src/consistency/repo.ts";

const PRD = "# PRD-009: v9\n\n## Done when\n- Wins are seen\n\n## Criteria\n- PRD-009-C1 A win is detected on any line [subject: win; serves 1]\n\n## Jobs\n\n### J-50 Win\nRequires: none. Anchors: `src/`.\nPursues: PRD-009-C1.\n";
const GRAPH = "# Graph\n\n## Outcomes\n\n| ID | Outcome | Factory outcome |\n|---|---|---|\n| [PRD-009](prd/PRD-009-v9.md) | v9 | outcomes/v9.md |\n\n## Jobs\n\n| Job | Title | Requires | Anchors | Status |\n|---|---|---|---|---|\n| J-50 | Win |  | `src/` | open |\n";
const NOW = new Date(Date.UTC(2026, 11, 24, 12));

async function world() {
  const read = (p: string) => (p === "prd/PRD-009-v9.md" ? PRD : undefined);
  const s = await productStore(parseProductJobs(GRAPH, read), undefined, { lines: outcomeLines(GRAPH, read), criteria: sourceCriteria(GRAPH, read) });
  for (const t of ["tests/J-50/row.spec.ts", "tests/J-50/column.spec.ts"]) {
    await s.addNode({ id: t, graph: "exploration", kind: "test", title: t, payload: { job: "J-50" } });
    await s.addEdge({ src: t, dst: "PRD-009-C1", kind: "proves" });
  }
  return s;
}
const run = (s: Awaited<ReturnType<typeof world>>, t: string, checkType: "integration" | "type_check", passed: boolean) =>
  s.recordEvidence({ testNode: t, checkType, passed, runAt: new Date(0), commit: "a".repeat(40), runLink: "l" });

test("a test with no run holds its criterion back; once every test has passed, it is proven", async () => {
  const s = await world();
  await run(s, "tests/J-50/row.spec.ts", "integration", true);
  await run(s, "tests/J-50/row.spec.ts", "type_check", true);
  assert.ok(!(await provenCriterionIds(s, PRODUCT_CHECKS, NOW)).includes("PRD-009-C1"));
  await run(s, "tests/J-50/column.spec.ts", "integration", true);
  assert.ok(!(await provenCriterionIds(s, PRODUCT_CHECKS, NOW)).includes("PRD-009-C1"), "no type_check run yet");
  await run(s, "tests/J-50/column.spec.ts", "type_check", true);
  assert.ok((await provenCriterionIds(s, PRODUCT_CHECKS, NOW)).includes("PRD-009-C1"));
});

test("one failing test fails it, and a superseded test does not count", async () => {
  const s = await world();
  for (const t of ["tests/J-50/row.spec.ts", "tests/J-50/column.spec.ts"]) await run(s, t, "type_check", true);
  await run(s, "tests/J-50/row.spec.ts", "integration", true);
  await run(s, "tests/J-50/column.spec.ts", "integration", false);
  assert.ok(!(await provenCriterionIds(s, PRODUCT_CHECKS, NOW)).includes("PRD-009-C1"));
  await s.setStatus("tests/J-50/column.spec.ts", "superseded");
  assert.ok((await provenCriterionIds(s, PRODUCT_CHECKS, NOW)).includes("PRD-009-C1"));
});

// Changed 2026-12-24 with the owner's yes for this gap (ADR-0041, as for J-151 in #432): "0.18.0 or later", so a
// later kit release (0.19.0, J-155) does not break it.
test("the factory follows kit 0.18.0 or later", () => {
  const [major, minor] = KIT_VERSION.split(".").map(Number) as [number, number];
  assert.ok(major > 0 || minor >= 18, `kit ${KIT_VERSION} is older than 0.18.0`);
});
