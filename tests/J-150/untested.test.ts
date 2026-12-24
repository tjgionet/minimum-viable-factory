// J-150 follow-up (kit 0.16.0 untested_criteria): a criterion that holds earlier mandates has no test of its own by
// design, so the gap list of criteria without tests leaves it out, as the kit's view does.
//   src/planning/gaps.ts criteriaWithoutTests skips criteria with a "holds" edge.
// Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { outcomeLines, parseProductJobs, productStore, sourceCriteria } from "../../src/build-job/product-jobs.ts";
import { criteriaWithoutTests } from "../../src/planning/gaps.ts";

const V1 = `# PRD-001: v1\n\n## Done when\n- It fits\n\n## Criteria\n- PRD-001-C1 Board fits [subject: board; serves 1]\n\n## Jobs\n\n### J-1 Fit\nRequires: none. Anchors: \`src/\`.\nPursues: PRD-001-C1.\n`;
const V2 = `# PRD-002: v2\n\n## Done when\n- Everything else still works\n\n## Criteria\n- PRD-002-C1 Earlier outcomes still hold [subject: earlier outcomes; serves 1; holds PRD-001]\n`;
const GRAPH = "# Graph\n\n## Outcomes\n\n| ID | Outcome | Factory outcome |\n|---|---|---|\n| [PRD-001](prd/PRD-001-v1.md) | v1 | outcomes/v1.md |\n| [PRD-002](prd/PRD-002-v2.md) | v2 | outcomes/v2.md |\n\n## Jobs\n\n| Job | Title | Requires | Anchors | Status |\n|---|---|---|---|---|\n| J-1 | Fit |  | `src/` | open |\n";

test("a holding criterion is not a criterion without tests; an untested ordinary one still is", async () => {
  const read = (p: string) => (p === "prd/PRD-001-v1.md" ? V1 : p === "prd/PRD-002-v2.md" ? V2 : undefined);
  const s = await productStore(parseProductJobs(GRAPH, read), undefined, { lines: outcomeLines(GRAPH, read), criteria: sourceCriteria(GRAPH, read) });
  assert.deepEqual(await criteriaWithoutTests(s), ["PRD-001-C1"]);
});
