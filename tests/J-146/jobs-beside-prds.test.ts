// J-146 (ADR-0045 point 3, ADR-0047 point 3): jobs belong to no PRD. A job of a new-shape product may sit in its own
// file, jobs/<J-n>.md ("### J-n Title", "Requires: … Anchors: ….", "Pursues: …."), beside the PRDs, and pursue
// criteria of any PRD; graph.md's Jobs table stays the index. When a product moves to criteria by source, graph.md's
// "## Aliases" table (| Old | New |) maps old criterion IDs to new ones, and the records are read through it, so the
// owner's confirmed replacements and the evidence keep their meaning.
//   src/build-job/product-jobs.ts
//     parseProductJobs reads a row's job from jobs/<J-n>.md when no PRD holds it (prd then absent); criterionAliases(graph)
//       -> Map<old, new>; productStore reads the records through the aliases of the graph its jobs came from.
// Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { criterionAliases, outcomeLines, parseProductJobs, productStore, sourceCriteria } from "../../src/build-job/product-jobs.ts";
import { replacedCriteria } from "../../src/planning/criteria.ts";

const PRD1 = "# PRD-001: v1\n\n## Done when\n- It plays\n\n## Criteria\n- PRD-001-C1 It plays [subject: play; serves 1]\n- PRD-001-C2 It shows a title [subject: title; serves 1]\n";
const PRD2 = "# PRD-002: v2\n\n## Done when\n- No title\n\n## Criteria\n- PRD-002-C1 No title shows [subject: title; serves 1; replaces PRD-001-C2]\n";
const JOB = (id: string, title: string, pursues: string, requires = "none") => `### ${id} ${title}\nRequires: ${requires}. Anchors: \`src/\`.\nPursues: ${pursues}.\n`;
const GRAPH = (aliases = "") => `# Graph

## Outcomes

| ID | Outcome | Factory outcome |
|---|---|---|
| [PRD-001](prd/PRD-001-v1.md) | v1 | outcomes/v1.md |
| [PRD-002](prd/PRD-002-v2.md) | v2 | outcomes/v2.md |

## Jobs

| Job | Title | Requires | Anchors | Status |
|---|---|---|---|---|
| J-1 | Play |  | \`src/\` | open |
| J-2 | No title | J-1 | \`src/\` | open |
${aliases}`;
const FILES: Record<string, string> = {
  "prd/PRD-001-v1.md": PRD1, "prd/PRD-002-v2.md": PRD2,
  "jobs/J-1.md": JOB("J-1", "Play", "PRD-001-C1, PRD-001-C2"),
  "jobs/J-2.md": JOB("J-2", "No title", "PRD-002-C1, PRD-001-C1", "J-1"),
};
const read = (p: string) => FILES[p];

test("a job sits beside the PRDs, in its own file, and may pursue criteria of any PRD", () => {
  const jobs = parseProductJobs(GRAPH(), read);
  const j2 = jobs.find((j) => j.id === "J-2")!;
  assert.deepEqual(j2.pursues, ["PRD-002-C1", "PRD-001-C1"]);
  assert.deepEqual(j2.criteria, ["No title shows", "It plays"]);
  assert.equal(j2.prd, undefined, "it belongs to no PRD");
  assert.deepEqual(j2.requires, ["J-1"]);
  assert.throws(() => parseProductJobs(GRAPH(), (p) => (p === "jobs/J-2.md" ? undefined : read(p))), /J-2/, "a row with no job anywhere is an error");
});

test("old criterion IDs are read through the aliases, so replacements and evidence keep their meaning", async () => {
  const ALIASES = "\n## Aliases\n\n| Old | New |\n|---|---|\n| J-7#1 | PRD-001-C2 |\n| J-1#1 | PRD-001-C1 |\n";
  assert.deepEqual([...criterionAliases(GRAPH(ALIASES))], [["J-7#1", "PRD-001-C2"], ["J-1#1", "PRD-001-C1"]]);
  const F = "tests/J-1/a.spec.ts";
  const records = new Map<string, string>([
    ["nodes.jsonl", JSON.stringify({ op: "node", node: { id: F, graph: "exploration", kind: "test", title: F, payload: { job: "J-1" } } }) + "\n"],
    ["edges.jsonl", [JSON.stringify({ op: "edge", edge: { src: F, dst: "J-1", kind: "proves" } }),
      JSON.stringify({ op: "edge", edge: { src: "PRD-002-C1", dst: "J-7#1", kind: "supersedes" } })].join("\n") + "\n"],
    ["evidence.jsonl", JSON.stringify({ op: "evidence", evidence: { testNode: F, checkType: "integration", passed: true, runAt: "2026-12-24T01:00:00Z", commit: "a".repeat(40), runLink: "l", criteria: ["J-1#1"] } }) + "\n"],
  ]);
  const g = GRAPH(ALIASES);
  const s = await productStore(parseProductJobs(g, read), (f) => records.get(f), { lines: outcomeLines(g, read), criteria: sourceCriteria(g, read) });
  assert.ok((await replacedCriteria(s)).has("PRD-001-C2"), "the owner's confirmation of J-7#1's replacement now names PRD-001-C2");
  assert.deepEqual((await s.listEdges({ kind: "proves", src: F })).map((e) => e.dst).sort(), ["J-1", "PRD-001-C1"], "old evidence proves the new ID");
});
