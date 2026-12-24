// J-140 follow-up (ADR-0045 point 3): the agents' readers see a new-shape job's criteria. A new-shape job lists no
// criteria of its own, only "Pursues:"; the reviewer and the design reviewer read its criteria from the PRDs' lists,
// and the product owner's live criteria (for pairs and replacements) include them.
//   src/reviewer/reviewer.ts resolvePursued(jobs, prdTexts) -> each new-shape job with the texts and subjects of the
//     criteria it pursues, in its Pursues order; old-shape jobs unchanged.
// Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { prdJobs, resolvePursued } from "../../src/reviewer/reviewer.ts";

const PRD8 = "# PRD-008: v8\n\n## Done when\n- No title\n\n## Criteria\n- PRD-008-C1 No title shows [subject: game name; serves 1]\n\n## Jobs\n\n### J-34 Keep it gone\nRequires: none. Anchors: `src/`.\nPursues: PRD-008-C1, PRD-007-C2.\n";
const PRD7 = "# PRD-007: v7\n\n## Done when\n- The hand points down\n\n## Criteria\n- PRD-007-C1 The hand points down [subject: hand; serves 1]\n- PRD-007-C2 The hand still moves [subject: hand motion; serves 1]\n";

test("a new-shape job's criteria are those it pursues, from any PRD", () => {
  const [j] = resolvePursued(prdJobs(PRD8), [PRD8, PRD7]);
  assert.deepEqual(j!.criteria, ["No title shows", "The hand still moves"]);
  assert.deepEqual(j!.subjects, ["game name", "hand motion"]);
  const old = prdJobs("# PRD-001: v1\n\n## Jobs\n\n### J-1 Play\nRequires: none. Anchors: `src/`.\n\n- It plays\n");
  assert.deepEqual(resolvePursued(old, []), old);
});

test("the reviewer, the design reviewer and the product owner use them", () => {
  const read = (p: string) => readFileSync(new URL(`../../src/${p}`, import.meta.url), "utf8");
  assert.match(read("reviewer/review-run.ts"), /resolvePursued\(/);
  assert.match(read("reviewer/design-review-run.ts"), /resolvePursued\(/);
  assert.match(read("product-owner/product-owner.ts"), /for \(const c of prdCriteria\(text\)\) nodes\.push\(/);
});
