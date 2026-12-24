// J-139 (ADR-0045 points 2 and 3, ADR-0047; ADR-0029): the agents work in criteria by source.
//   src/product-owner/product-owner.ts
//     prdText(proposal, outcome, factoryRepository, { shape: "new" | "old" }) -> the PRD file. For a product of the new
//       shape: the proposal's criteria listed once under "## Criteria" as "<PRD>-C<n>", in order of first mention,
//       identical lines once; a job's entry that is a live criterion's ID alone (for example "PRD-008-C3") is pursued,
//       not listed again; each job "Pursues:" its criteria. The old shape is as before.
//     checkServes leaves a criterion ID entry alone; checkPursuedIds(proposal, live) refuses (bad_proposal) an ID
//       entry that is not a live criterion of the product.
//     The product owner's rules say a job may pursue a live criterion by its ID alone.
//   src/build-job/build-job.ts the build brief lists the IDs of the criteria the job pursues (criteriaIds), and the
//     test writer's instructions say to name them as the brief gives them.
//   src/reviewer/reviewer.ts the reviewer reads criteria against each Done when line and the mandates a product keeps.
// Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { checkPursuedIds, checkServes, prdText, PRODUCT_OWNER_PLANNING_RULES, type Proposal } from "../../src/product-owner/product-owner.ts";
import { TEST_WRITER_INSTRUCTIONS } from "../../src/build-job/build-job.ts";
import { REVIEWER_INSTRUCTIONS } from "../../src/reviewer/reviewer.ts";
import { prdCriteria, prdJobs } from "../../src/reviewer/reviewer.ts";

const OUTCOME = { file: "outcomes/v9.md", title: "v9", personas: ["a child"], doneWhen: ["It fits", "Nothing to read"] };
const P: Proposal = { repository: "tjgionet/tictactoe", prd: { id: "PRD-009", title: "v9" }, jobs: [
  { id: "J-40", title: "Fit", criteria: ["The board fits [subject: board; serves 1]", "No words show [subject: words; serves 2]"], requires: [], anchors: ["src/"] },
  { id: "J-41", title: "Words", criteria: ["No words show [subject: words; serves 2]", "PRD-008-C3"], requires: ["J-40"], anchors: ["src/"] },
] };

test("a new-shape product gets its criteria once, by source, and jobs that pursue them", () => {
  const text = prdText(P, OUTCOME, "tjgionet/minimum-viable-factory", { shape: "new" });
  assert.deepEqual(prdCriteria(text).map((c) => [c.id, c.text, c.serves]), [
    ["PRD-009-C1", "The board fits", [1]], ["PRD-009-C2", "No words show", [2]]]);
  assert.deepEqual(prdJobs(text).map((j) => [j.id, j.pursues]), [["J-40", ["PRD-009-C1", "PRD-009-C2"]], ["J-41", ["PRD-009-C2", "PRD-008-C3"]]]);
  const old = prdText(P, OUTCOME, "tjgionet/minimum-viable-factory", { shape: "old" });
  assert.doesNotMatch(old, /## Criteria/);
  assert.deepEqual(prdJobs(old)[0]!.criteria, ["The board fits", "No words show"]);
});

test("a job may pursue a live criterion by its ID; an unknown ID is refused", () => {
  assert.deepEqual(checkServes(P, 2), { ok: true });
  assert.deepEqual(checkPursuedIds(P, new Set(["PRD-008-C3"])), { ok: true });
  const r = checkPursuedIds(P, new Set(["PRD-008-C1"]));
  assert.equal(r.ok, false);
  assert.match((r as any).detail, /PRD-008-C3/);
  assert.match(PRODUCT_OWNER_PLANNING_RULES, /ID alone/);
});

test("the test writer names the criteria by the IDs its brief lists; the reviewer reads lines and mandates", () => {
  assert.match(TEST_WRITER_INSTRUCTIONS, /as the brief lists them/);
  assert.match(readFileSync(new URL("../../src/build-job/build-job.ts", import.meta.url), "utf8"), /criteriaIds: job\.pursues \?\?/);
  assert.match(REVIEWER_INSTRUCTIONS, /Done when line/);
  assert.match(REVIEWER_INSTRUCTIONS, /mandates/);
});
