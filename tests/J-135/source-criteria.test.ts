// J-135 (ADR-0045 points 1 to 3): criteria belong to their source, and jobs name the criteria they pursue.
// Why: a criterion's ID belonged to its job ("J-33#2"), so two jobs could not work on one criterion, and a job was the
// thing proven (owner, 2026-12-24: "a job is a tranche of work delivered by a factory; it may operate in pursuit of
// one or more criterion"; kit 0.12.0).
//   A PRD of the new shape lists its criteria once, under "## Criteria", each "- PRD-008-C3 <text> [subject: …;
//   serves 2]", and each job carries a line "Pursues: PRD-008-C1, PRD-008-C3." under its heading, with no criteria of
//   its own. The old shape (criteria as bullets under each job, IDs "J-n#m") still loads while no PRD of the product
//   uses the new one.
//   src/planning/criteria.ts
//     CRITERION_ID: either form, "J-33#2" or "<PRD-008|ER-001|ADR-0027>-C<n>"; replaces/refines/unrelated and test
//     tags ("[PRD-008-C3]", "[PRD-008-C1, ER-001-C1]") take either; replacedCriteria counts either.
//   src/reviewer/reviewer.ts
//     prdCriteria(text) -> { id, text, subject?, serves?, replaces?, refines?, unrelated? }[] from "## Criteria";
//       an ID that is not "<this PRD>-C<n>" throws. prdJobs(text) also reads each job's pursues from "Pursues:".
//   src/build-job/product-jobs.ts
//     ProductJob.pursues (the criteria IDs it pursues; the old shape gives its own "J-n#m" IDs); for the new shape a
//       job's criteria are the texts of the criteria it pursues, in its Pursues order.
//     parseProductJobs throws for a new-shape job that pursues nothing or a criterion no PRD of the product has, and
//       for a product that mixes the shapes.
//     sourceCriteria(graph, readPrd) -> { id, prd, text, subject?, serves?, … }[] for every new-shape PRD.
//     productStore(jobs, records, { lines, criteria }): criteria nodes by their IDs (payload.source = the PRD);
//       "serves" edges from each criterion to the lines it serves (both shapes); one "outcome" node per PRD with a
//       "part_of" edge from each of its lines; "pursues" edges from each job to each criterion it pursues (both
//       shapes); and, after the records, a "proves" edge from each test file to each criterion its latest
//       integration record names, where that criterion is a node.
//   src/build-job/job-patch.ts  checkJobPatch(patch, { …, criteria, productCriteria }): with productCriteria, a test
//     may name any of them, and every criterion in criteria (the job's pursued) must be named.
// No network calls. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { CRITERION_ID, criterionTags, replacedCriteria, splitCriterion, SUPERSEDES } from "../../src/planning/criteria.ts";
import { prdCriteria, prdJobs } from "../../src/reviewer/reviewer.ts";
import { outcomeLines, parseProductJobs, productStore, sourceCriteria } from "../../src/build-job/product-jobs.ts";
import { checkJobPatch, JOB_PATCH_REFUSALS, type JobPatch } from "../../src/build-job/job-patch.ts";

const PRD8 = `# PRD-008: v8

Outcome: outcomes/v8.md in tjgionet/minimum-viable-factory, approved by the owner.

## Done when
- No title is shown
- The screen still fits a phone

## Criteria
- PRD-008-C1 No title is visible at any state [subject: game name; serves 1]
- PRD-008-C2 The title element is hidden if present [subject: game name; serves 1]
- PRD-008-C3 The board fits before the first move [subject: board fits on screen; serves 2]

## Jobs

### J-32 Remove the title
Requires: none. Anchors: \`src/\`.
Pursues: PRD-008-C1, PRD-008-C2.

### J-33 Fit the phone
Requires: J-32. Anchors: \`src/\`.
Pursues: PRD-008-C3, PRD-008-C1.
`;
const GRAPH = `# Graph

## Outcomes

| ID | Outcome | Factory outcome |
|---|---|---|
| [PRD-008](prd/PRD-008-v8.md) | v8 | outcomes/v8.md |

## Jobs

| Job | Title | Requires | Anchors | Status |
|---|---|---|---|---|
| J-32 | Remove the title |  | \`src/\` | open |
| J-33 | Fit the phone | J-32 | \`src/\` | open |
`;
const reader = (prd: string) => (p: string) => (p === "prd/PRD-008-v8.md" ? prd : undefined);
const read = reader(PRD8);

test("criterion IDs take either form, in tags, tests and replacements", () => {
  for (const id of ["J-33#2", "PRD-008-C3", "ER-001-C1", "ADR-0027-C12"]) assert.ok(CRITERION_ID.test(id), id);
  for (const id of ["PRD-8-C3", "ER-001#1", "ADR-27-C1", "PRD-008-C", "J-33"]) assert.ok(!CRITERION_ID.test(id), id);
  assert.deepEqual(criterionTags("fits [PRD-008-C3]"), ["PRD-008-C3"]);
  assert.deepEqual(criterionTags("logs and fit [PRD-008-C3, ER-001-C1] and [J-7#2]"), ["PRD-008-C3", "ER-001-C1", "J-7#2"]);
  assert.deepEqual(splitCriterion("Hidden [subject: game name; replaces J-7#1, PRD-002-C4; serves 1]").replaces, ["J-7#1", "PRD-002-C4"]);
});

test("a new-shape PRD lists its criteria once, and its jobs name the criteria they pursue", () => {
  const c = prdCriteria(PRD8);
  assert.deepEqual(c.map((x) => [x.id, x.subject, x.serves]), [
    ["PRD-008-C1", "game name", [1]], ["PRD-008-C2", "game name", [1]], ["PRD-008-C3", "board fits on screen", [2]]]);
  assert.equal(c[2]!.text, "The board fits before the first move");
  assert.throws(() => prdCriteria(PRD8.replace("- PRD-008-C3", "- PRD-007-C3")), /PRD-007-C3/);
  assert.deepEqual(prdJobs(PRD8).map((j) => [j.id, j.pursues, j.criteria.length]), [["J-32", ["PRD-008-C1", "PRD-008-C2"], 0], ["J-33", ["PRD-008-C3", "PRD-008-C1"], 0]]);

  const jobs = parseProductJobs(GRAPH, read);
  const j33 = jobs.find((j) => j.id === "J-33")!;
  assert.deepEqual(j33.pursues, ["PRD-008-C3", "PRD-008-C1"]);
  assert.deepEqual(j33.criteria, ["The board fits before the first move", "No title is visible at any state"]);
  assert.deepEqual(sourceCriteria(GRAPH, read).map((x) => [x.id, x.prd]), [["PRD-008-C1", "PRD-008"], ["PRD-008-C2", "PRD-008"], ["PRD-008-C3", "PRD-008"]]);
});

test("a job that pursues nothing, or a criterion the product does not have, is refused; so is a product mixing shapes", () => {
  assert.throws(() => parseProductJobs(GRAPH, reader(PRD8.replace("Pursues: PRD-008-C3, PRD-008-C1.\n", ""))), /J-33/);
  assert.throws(() => parseProductJobs(GRAPH, reader(PRD8.replace("Pursues: PRD-008-C3, PRD-008-C1.", "Pursues: PRD-008-C9."))), /PRD-008-C9/);
  const OLD = `# PRD-001: v1\n\n## Done when\n- It plays\n\n## Jobs\n\n### J-1 Play\nRequires: none. Anchors: \`src/\`.\n\n- It plays [subject: play; serves 1]\n`;
  const MIXED = GRAPH.replace("| [PRD-008](prd/PRD-008-v8.md) | v8 | outcomes/v8.md |", "| [PRD-001](prd/PRD-001-v1.md) | v1 | outcomes/v1.md |\n| [PRD-008](prd/PRD-008-v8.md) | v8 | outcomes/v8.md |")
    .replace("| J-32 | Remove the title |", "| J-1 | Play |  | `src/` | open |\n| J-32 | Remove the title |");
  const both = (p: string) => (p === "prd/PRD-001-v1.md" ? OLD : read(p));
  assert.throws(() => parseProductJobs(MIXED, both), /shape/);
  // The old shape alone still loads, and its jobs pursue their own criteria.
  const OLDGRAPH = MIXED.replace("| [PRD-008](prd/PRD-008-v8.md) | v8 | outcomes/v8.md |\n", "").replace(/\| J-32 [^\n]*\n\| J-33 [^\n]*\n/, "");
  const old = parseProductJobs(OLDGRAPH, (p) => (p === "prd/PRD-001-v1.md" ? OLD : undefined));
  assert.deepEqual(old[0]!.pursues, ["J-1#1"]);
});

test("the store holds criteria by source, with serves, part_of, pursues, and proves from the evidence", async () => {
  const jobs = parseProductJobs(GRAPH, read);
  const s = await productStore(jobs, undefined, { lines: outcomeLines(GRAPH, read), criteria: sourceCriteria(GRAPH, read) });
  const c3 = await s.getNode("PRD-008-C3");
  assert.equal(c3?.kind, "criterion");
  assert.equal(c3?.payload?.["source"], "PRD-008");
  assert.equal(await s.getNode("J-33#1"), undefined, "no job-owned criteria for the new shape");
  assert.deepEqual((await s.listEdges({ kind: "serves", src: "PRD-008-C3" })).map((e) => e.dst), ["PRD-008#2"]);
  assert.equal((await s.getNode("PRD-008"))?.kind, "outcome");
  assert.deepEqual((await s.listEdges({ kind: "part_of", dst: "PRD-008" })).map((e) => e.src).sort(), ["PRD-008#1", "PRD-008#2"]);
  assert.deepEqual((await s.listEdges({ kind: "pursues", src: "J-33" })).map((e) => e.dst).sort(), ["PRD-008-C1", "PRD-008-C3"]);
  assert.deepEqual((await s.listEdges({ kind: "pursues", dst: "PRD-008-C1" })).map((e) => e.src).sort(), ["J-32", "J-33"], "two jobs pursue one criterion");

  // proves edges come from the latest integration record's named criteria, once the records are in.
  const F = "tests/J-33/fit.spec.ts";
  const records = new Map<string, string>([
    ["nodes.jsonl", JSON.stringify({ op: "node", node: { id: F, graph: "exploration", kind: "test", title: F, payload: { job: "J-33" } } }) + "\n"],
    ["edges.jsonl", JSON.stringify({ op: "edge", edge: { src: F, dst: "J-33", kind: "proves" } }) + "\n"],
    ["evidence.jsonl", [
      { testNode: F, checkType: "integration", passed: true, runAt: "2026-12-24T01:00:00Z", commit: "a".repeat(40), runLink: "l", criteria: ["PRD-008-C1", "PRD-008-C3"] },
      { testNode: F, checkType: "integration", passed: true, runAt: "2026-12-24T02:00:00Z", commit: "b".repeat(40), runLink: "l", criteria: ["PRD-008-C3", "PRD-009-C1"] },
    ].map((e) => JSON.stringify({ op: "evidence", evidence: e })).join("\n") + "\n"],
  ]);
  const r = await productStore(jobs, (f) => records.get(f), { lines: outcomeLines(GRAPH, read), criteria: sourceCriteria(GRAPH, read) });
  assert.deepEqual((await r.listEdges({ kind: "proves", src: F })).map((e) => e.dst).sort(), ["J-33", "PRD-008-C3"], "the newest record's criteria that exist");
});

test("an old-shape store gains serves and pursues edges beside its own", async () => {
  const OLD = `# PRD-001: v1\n\n## Done when\n- It plays\n\n## Jobs\n\n### J-1 Play\nRequires: none. Anchors: \`src/\`.\n\n- It plays [subject: play; serves 1]\n`;
  const G = GRAPH.replace("| [PRD-008](prd/PRD-008-v8.md) | v8 | outcomes/v8.md |", "| [PRD-001](prd/PRD-001-v1.md) | v1 | outcomes/v1.md |").replace(/\| J-32 [^\n]*\n\| J-33 [^\n]*\n/, "| J-1 | Play |  | `src/` | open |\n");
  const rd = (p: string) => (p === "prd/PRD-001-v1.md" ? OLD : undefined);
  const s = await productStore(parseProductJobs(G, rd), undefined, { lines: outcomeLines(G, rd), criteria: sourceCriteria(G, rd) });
  assert.deepEqual((await s.listEdges({ kind: "serves", src: "J-1#1" })).map((e) => e.dst), ["PRD-001#1"]);
  assert.deepEqual((await s.listEdges({ kind: "pursues", src: "J-1" })).map((e) => e.dst), ["J-1#1"]);
});

test("replacements and tests patches work with criteria by source", async () => {
  const s = await productStore(parseProductJobs(GRAPH, read), undefined, { criteria: sourceCriteria(GRAPH, read) });
  await s.addEdge({ src: "PRD-008-C3", dst: "PRD-008-C2", kind: SUPERSEDES });
  assert.ok((await replacedCriteria(s)).has("PRD-008-C2"));

  const patch = (content: string): JobPatch => ({ repository: "tjgionet/tictactoe", job: "J-33", stage: "tests", baseSha: "a".repeat(40), title: "J-33: tests",
    files: [{ path: "tests/J-33/fit.spec.ts", content }] });
  const spec = (...names: string[]) => `import { test } from '@playwright/test';\n${names.map((n) => `test('${n}', async () => {});`).join("\n")}\n`;
  const ctx = { factoryRepository: "tjgionet/minimum-viable-factory", granted: ["tjgionet/tictactoe"], anchors: ["src/"],
    criteria: ["PRD-008-C3", "PRD-008-C1"], productCriteria: ["PRD-008-C1", "PRD-008-C2", "PRD-008-C3", "ER-001-C1"] };
  // Changed 2026-12-24 with the owner's yes (ADR-0041): one test per criterion (J-155, kit 0.19.0), so the test naming
  // two criteria is split in two.
  assert.deepEqual(checkJobPatch(patch(spec("fits [PRD-008-C3]", "no title [PRD-008-C1]", "no secret [ER-001-C1]")), ctx), { ok: true });
  const missed = checkJobPatch(patch(spec("fits [PRD-008-C3]", "also [PRD-008-C2]")), ctx);
  assert.equal((missed as any).reason, JOB_PATCH_REFUSALS.criteriaTags);
  assert.match((missed as any).detail, /PRD-008-C1/);
  const unknown = checkJobPatch(patch(spec("fits [PRD-008-C3, PRD-008-C1]", "x [PRD-009-C1]")), ctx);
  assert.match((unknown as any).detail, /PRD-009-C1/);
});
