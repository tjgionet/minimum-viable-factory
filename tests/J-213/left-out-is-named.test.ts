// J-213 (ADR-0046 point 2): the consistency reviewer is told what it was not shown. graph.md passed 40,000 characters
// and was cut there, so the newest jobs and every decision were missing, and neither the reviewer nor its comment said so.
//   src/consistency/review-context.ts
//     CONTEXT_CAPS = { diff, document, decision, decisions }: characters, and for decisions how many are shown.
//     reviewContext({ diff, agents?, graph?, decisions: [{ id, path, text }] }) -> { blocks: { label, content }[], leftOut: string[] }
//       diff: git's own, shown in whole files; one that does not fit is left out by its path.
//       graph: whole when it fits; otherwise everything but its table rows, then the rows of the IDs the diff names,
//       then the other rows while they fit, all in the file's order. A row left out is named by its ID.
//       decisions: the ones the change names, in order. One cut, or past the count, is named.
//       When anything is left out, the last block says what.
//   src/consistency/review.ts commentBody(findings, { skipped?, leftOut? }): the comment names what was left out.
// Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CONTEXT_CAPS, reviewContext } from "../../src/consistency/review-context.ts";
import { commentBody } from "../../src/consistency/review.ts";

const file = (path: string, body: string) => `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1 +1 @@\n+${body}\n`;
const graphOf = (jobs: number) => [
  "# Graph", "", "Intro.", "", "## Jobs", "", "| Job | Title | Requires |", "|---|---|---|",
  ...Array.from({ length: jobs }, (_, i) => `| J-${i + 1} | Job number ${i + 1} ${"x".repeat(200)} | |`),
  "", "## Decisions", "", "| ID | Decision | Status |", "|---|---|---|",
  "| [ADR-0001](adr/ADR-0001-a.md) | The first | Accepted |", "| [ADR-0002](adr/ADR-0002-b.md) | The second | Accepted |", "", "The end.",
].join("\n");
const content = (r: ReturnType<typeof reviewContext>, label: RegExp) => r.blocks.find((b) => label.test(b.label))?.content ?? "";

test("a row the change names is shown wherever it stands in graph.md, and each row left out is named", () => {
  const jobs = Math.ceil((CONTEXT_CAPS.document * 2) / 200);
  const graph = graphOf(jobs);
  const r = reviewContext({ diff: file("prd/PRD-001-a.md", `J-${jobs} follows ADR-0002`), graph, decisions: [] });
  const shown = content(r, /^graph\.md/);
  assert.ok(shown.length <= CONTEXT_CAPS.document, `${shown.length} characters`);
  assert.ok(shown.includes(`| J-${jobs} |`), "the last job, which the change names");
  assert.ok(shown.includes("| [ADR-0002]"), "the decision the change names");
  assert.ok(shown.includes("## Decisions") && shown.includes("The end."), "all that is not a row");
  assert.ok(shown.indexOf("## Jobs") < shown.indexOf(`| J-${jobs} |`) && shown.indexOf(`| J-${jobs} |`) < shown.indexOf("## Decisions"), "in the file's order");
  const told = r.leftOut.join("\n");
  for (let i = 1; i <= jobs; i++) assert.notEqual(shown.includes(`| J-${i} |`), new RegExp(`\\bJ-${i}\\b`).test(told), `J-${i} is either shown or named as left out`);
  assert.equal(content({ ...r, blocks: r.blocks.slice(-1) }, /left out/), told, "the reviewer is told, last");
});

test("a diff is shown in whole files, and a decision cut or not shown is named", () => {
  const big = "y".repeat(CONTEXT_CAPS.diff - 200);
  const decisions = Array.from({ length: CONTEXT_CAPS.decisions + 1 }, (_, i) => {
    const id = `ADR-${String(i + 1).padStart(4, "0")}`;
    return { id, path: `adr/${id}-x.md`, text: i === 0 ? "z".repeat(CONTEXT_CAPS.decision + 1) : `text of ${id}` };
  });
  const r = reviewContext({ diff: file("a.md", big) + file("b.md", "w".repeat(400)) + file("c.md", "short"), decisions });
  const diff = content(r, /diff/);
  assert.ok(diff.includes("a/a.md") && diff.includes("+short") && !diff.includes("b/b.md"));
  assert.ok(diff.length <= CONTEXT_CAPS.diff);
  const told = r.leftOut.join("\n");
  assert.match(told, /b\.md/);
  assert.doesNotMatch(told, /\b[ac]\.md/);
  assert.match(told, /ADR-0001/, "cut");
  assert.match(told, new RegExp(decisions.at(-1)!.id), "past the count");
  assert.doesNotMatch(told, /ADR-0002/);
});

test("nothing is said to be left out when nothing is", () => {
  const graph = graphOf(3), diff = file("a.md", "J-1");
  const r = reviewContext({ diff, agents: "Rules.", graph, decisions: [{ id: "ADR-0001", path: "adr/ADR-0001-a.md", text: "One." }] });
  assert.deepEqual(r.leftOut, []);
  assert.deepEqual(r.blocks.map((b) => b.content), [diff, "Rules.", graph, "One."]);
});

test("the comment names what was left out, with and without findings, and the workflow passes it on", () => {
  const leftOut = ["graph.md, rows: J-7, J-8"];
  for (const f of [[], [{ file: "a.md", line: 1, finding: "x", case: null }]]) {
    assert.match(commentBody(f, { leftOut }), /J-7, J-8/);
    assert.doesNotMatch(commentBody(f, { leftOut: [] }), /not shown/i);
  }
  const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
  const wf = read(".github/workflows/consistency-review.yml");
  assert.match(wf, /left_out: \$\{\{ steps\.review\.outputs\.left_out \}\}/);
  assert.match(wf, /LEFT_OUT: \$\{\{ needs\.review\.outputs\.left_out \}\}/);
  assert.match(read("src/consistency/review-cli.ts"), /reviewContext\(/);
  assert.match(read("src/consistency/review-post-cli.ts"), /LEFT_OUT/);
});
