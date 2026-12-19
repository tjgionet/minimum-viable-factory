// J-106 slice: a product's jobs are read from its own graph.md and PRD (ADR-0022), and the next job is the top of its
// frontier, chosen by the coordinator's code (J-104), with a brief assembled by code. The graph's Status column is a
// cache and never counts as proof. Malformed graphs are refused, not guessed at.
// Locked once merged: an implementation pull request may not change it (ADR-0005).
//
// The implementation is src/build-job/product-jobs.ts. It exports:
//   parseProductJobs(graph, readPrd) -> { id, title, requires, anchors, criteria }[]   throws on a malformed graph
//   prdFiles(graph) -> string[]                         the prd/ files the Outcomes table links
//   nextProductJob(jobs, now) -> { job, brief } | undefined
import { test } from "node:test";
import assert from "node:assert/strict";
import { nextProductJob, parseProductJobs, prdFiles } from "../../src/build-job/product-jobs.ts";
import { GRAPH, PRD, PRD_PATH } from "./fixture.ts";

const T0 = new Date("2026-12-19T12:00:00Z");
const read = (p: string) => (p === PRD_PATH ? PRD : undefined);

test("the product's jobs come from graph.md, with criteria from the PRD it links", () => {
  assert.deepEqual(prdFiles(GRAPH), [PRD_PATH]);
  const jobs = parseProductJobs(GRAPH, read);
  assert.deepEqual(jobs.map((j) => j.id), ["J-1", "J-2", "J-3"]);
  assert.deepEqual(jobs[0], {
    id: "J-1",
    title: "Scaffold project structure",
    requires: [],
    anchors: ["index.html", "src/"],
    criteria: [
      "A developer can run the app locally with a single command",
      "The project has an index.html, a main entry point, and a CSS file at known paths",
    ],
  });
  assert.deepEqual(jobs[2]!.requires, ["J-2"]);
  assert.deepEqual(jobs[2]!.criteria, ["Tapping an empty cell marks it with X"]);
});

test("the next job is the top of the frontier, and a Status of proven in graph.md is not proof", async () => {
  const next = await nextProductJob(parseProductJobs(GRAPH, read), T0);
  assert.ok(next);
  assert.equal(next.job.id, "J-1");
  assert.equal(next.brief.jobId, "J-1");
  assert.deepEqual(next.brief.criteria, next.job.criteria);
  assert.deepEqual([...next.brief.anchors].sort(), ["index.html", "src/"]);

  // J-2 says proven, but nothing proves it: J-3, which requires it, is never the next job; nor is J-2 before J-1.
  const withoutJ1 = parseProductJobs(GRAPH, read).filter((j) => j.id !== "J-1").map((j) => ({ ...j, requires: j.requires.filter((r) => r !== "J-1") }));
  assert.equal((await nextProductJob(withoutJ1, T0))?.job.id, "J-2");
});

test("a graph with no jobs has no next job", async () => {
  assert.equal(await nextProductJob(parseProductJobs("# Graph\n", read), T0), undefined);
});

test("a malformed graph, or a PRD it links that is missing, is refused", () => {
  const bad = [
    GRAPH.replace("| Job | Title | Requires | Anchors | Status |", "| Job | Title | Anchors | Status |"),
    GRAPH.replace("| J-3 | Player move | J-2 | `src/` | open |", "| J-3 | Player move | J-9 | `src/` | open |"),
    GRAPH.replace("| J-3 | Player move | J-2 | `src/` | open |", "| J-3 | Player move | J-2 | src/ | open |"),
    GRAPH.replace("| J-3 | Player move | J-2 | `src/` | open |", "| X-3 | Player move | J-2 | `src/` | open |"),
    GRAPH.replace("| J-3 | Player move | J-2 | `src/` | open |", "| J-2 | Player move | J-1 | `src/` | open |"),
    GRAPH.replace("| J-3 | Player move | J-2 | `src/` | open |", "| J-3 | Player move | J-2 | `src/` |"),
    GRAPH.replace(`[PRD-001](${PRD_PATH})`, "PRD-001"),
  ];
  for (const g of bad) assert.throws(() => parseProductJobs(g, read), Error, g);
  assert.throws(() => parseProductJobs(GRAPH, () => undefined), /not in the repository/);
});
