// J-140 follow-up (ADR-0045, ADR-0047): every reader of a product reads a new-shape product whole. Found when tictactoe
// moved (tictactoe #164): readers that fetched only the PRDs could not parse its jobs ("J-1 is in graph.md, but no PRD
// holds it and there is no jobs/J-1.md"), and a store built without the PRDs' criteria could not replay records that
// name them ("no node PRD-005-C1").
//   src/build-job/product-jobs.ts
//     jobFilePaths(graph, prdTexts) -> the jobs/<J-n>.md a reader fetches beside the PRDs: for a new-shape product
//       (a PRD with "## Criteria"), each Jobs row no PRD holds; none for the old shape.
//     productStore, given a new-shape product's jobs and no criteria or lines, uses the ones parsed with them.
//   src/planning/gaps.ts colours a criterion by source from the tests that prove it; lines count "serves"; a
//     mandate's check is not a product test with no criterion.
// Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { jobFilePaths, parseProductJobs, productStore } from "../../src/build-job/product-jobs.ts";
import { criterionColours, lineColours, testsWithoutCriteria } from "../../src/planning/gaps.ts";

const PRD = "# PRD-001: v1\n\n## Done when\n- It plays\n\n## Criteria\n- PRD-001-C1 It plays [subject: play; serves 1]\n";
const GRAPH = "# Graph\n\n## Outcomes\n\n| ID | Outcome | Factory outcome |\n|---|---|---|\n| [PRD-001](prd/PRD-001-v1.md) | v1 | outcomes/v1.md |\n\n## Jobs\n\n| Job | Title | Requires | Anchors | Status |\n|---|---|---|---|---|\n| J-1 | Play |  | `src/` | open |\n";
const FILES: Record<string, string> = { "prd/PRD-001-v1.md": PRD, "jobs/J-1.md": "### J-1 Play\nRequires: none. Anchors: `src/`.\nPursues: PRD-001-C1.\n" };

test("a reader fetches a new-shape product's job files beside its PRDs; an old-shape product has none", () => {
  assert.deepEqual(jobFilePaths(GRAPH, [PRD]), ["jobs/J-1.md"]);
  assert.deepEqual(jobFilePaths(GRAPH, ["# PRD-001: v1\n\n## Jobs\n\n### J-1 Play\n- It plays\n"]), []);
});

test("a store from a new-shape product's jobs alone holds its criteria and lines, so records naming them replay", async () => {
  const jobs = parseProductJobs(GRAPH, (p) => FILES[p]);
  const T = "tests/J-1/a.spec.ts";
  const records = new Map<string, string>([
    ["nodes.jsonl", [JSON.stringify({ op: "node", node: { id: T, graph: "exploration", kind: "test", title: T, payload: { job: "J-1" } } }),
      JSON.stringify({ op: "node", node: { id: "enterprise/ER-001-C1", graph: "exploration", kind: "test", title: "e", payload: { mandate: "ER-001" } } })].join("\n") + "\n"],
    ["edges.jsonl", [JSON.stringify({ op: "edge", edge: { src: T, dst: "J-1", kind: "proves" } }), JSON.stringify({ op: "edge", edge: { src: T, dst: "PRD-001-C1", kind: "proves" } })].join("\n") + "\n"],
    ["evidence.jsonl", JSON.stringify({ op: "evidence", evidence: { testNode: T, checkType: "integration", passed: true, runAt: "2026-12-24T01:00:00Z", commit: "a".repeat(40), runLink: "l", criteria: ["PRD-001-C1"] } }) + "\n"],
  ]);
  const s = await productStore(jobs, (f) => records.get(f));
  assert.equal((await s.getNode("PRD-001-C1"))?.kind, "criterion");
  assert.deepEqual([...(await criterionColours(s))], [["PRD-001-C1", "green"]]);
  assert.deepEqual([...(await lineColours(s))], [["PRD-001#1", "green"]]);
  assert.deepEqual(await testsWithoutCriteria(s), [], "the mandate's check is not a product test");
});
