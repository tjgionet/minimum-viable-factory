// J-107 (ADR-0029): when the gate merges the product owner's proposal, it records the work against the jobs the
// proposal's own PRD files define. A proposal for a second outcome carries only its new PRD and the updated graph.md;
// the product's earlier PRD is not in it, so reading the jobs through graph.md failed and nothing was recorded on the
// first live v2 proposal (run 50680688303, 2026-12-20).
//   src/gate/agent-work-records.ts  proposedJobIds(files: { path, content }[]) -> the job IDs of every prd/*.md in it,
//     in order; [] if it holds none
// No network calls. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { proposedJobIds } from "../../src/gate/agent-work-records.ts";

const PRD2 = "# PRD-002: v2\n\n## Jobs\n\n### J-7 Header\nRequires: J-2. Anchors: `src/`.\n\n- The name shows\n\n### J-8 Turn\nRequires: J-7. Anchors: `src/`.\n\n- A picture shows the turn\n";
const GRAPH = "| J-1 | a | | `src/` | open |\n| J-7 | Header | J-2 | `src/` | open |\n";

test("the jobs are those of the PRD files in the proposal, not the whole graph's", () => {
  assert.deepEqual(proposedJobIds([{ path: "graph.md", content: GRAPH }, { path: "prd/PRD-002-v2.md", content: PRD2 }]), ["J-7", "J-8"]);
  assert.deepEqual(proposedJobIds([{ path: "graph.md", content: GRAPH }]), []);
  assert.deepEqual(proposedJobIds([{ path: "docs/PRD-002.md", content: PRD2 }]), [], "only prd/ files");
});
