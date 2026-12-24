// J-147 (ADR-0047 points 3 and 4): a job is a plan item until its final pull request merges; the gate records each
// pull request of a job it merges, a delivery; the job's ID stays a name its records use after it leaves graph.md.
//   src/store/deliveries.ts
//     recordDelivery(store, { job, pr, stage: "tests" | "implementation", mergedAt }) -> the delivery's node ID: a node
//       (graph "exploration", kind "delivery") with payload { job, pr, stage, final, mergedAt }; final for the
//       implementation stage. Recording the same pull request twice adds nothing.
//     deliveredJobIds(store) -> jobs with a final delivery, or, before deliveries were recorded, with any passing
//       integration evidence on their tests (it was built).
//   src/build-job/product-jobs.ts
//     productStore: a job graph.md no longer holds is added as a history node (kind "job", payload.history true), so
//       its records load, only if it was delivered: another job requires it (checked against the delivered set), or
//       the records hold its final delivery; any other job's records are still refused (J-106). History jobs are
//       never on the frontier.
//     parseProductJobs(graph, readPrd, { delivered }): a `requires` naming a job not in the Jobs table is allowed only
//       if it is in delivered.
//   The gate records a delivery when it merges a job's tests (src/gate/job-apply-cli.ts) and its code
//     (src/gate/job-evidence.ts record, final).
// Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { deliveredJobIds, recordDelivery } from "../../src/store/deliveries.ts";
import { parseProductJobs, productStore } from "../../src/build-job/product-jobs.ts";
import { frontierJobs } from "../../src/coordinator/frontier.ts";
import { PRODUCT_CHECKS } from "../../src/build-job/product-jobs.ts";

const PRD = "# PRD-001: v1\n\n## Done when\n- It plays\n\n## Jobs\n\n### J-1 Play\nRequires: none. Anchors: `src/`.\n\n- It plays\n\n### J-2 Fix\nRequires: J-1. Anchors: `src/`.\n\n- It is fixed\n";
const GRAPH = (rows: string) => `# Graph\n\n## Outcomes\n\n| ID | Outcome | Factory outcome |\n|---|---|---|\n| [PRD-001](prd/PRD-001-v1.md) | v1 | outcomes/v1.md |\n\n## Jobs\n\n| Job | Title | Requires | Anchors | Status |\n|---|---|---|---|---|\n${rows}\n`;
const read = (p: string) => (p === "prd/PRD-001-v1.md" ? PRD : undefined);
const BOTH = "| J-1 | Play |  | `src/` | open |\n| J-2 | Fix | J-1 | `src/` | open |";

test("a job is delivered by its final pull request; its tests pull request alone does not deliver it", async () => {
  const s = await productStore(parseProductJobs(GRAPH(BOTH), read));
  const id = await recordDelivery(s, { job: "J-1", pr: "https://github.com/o/p/pull/1", stage: "tests", mergedAt: new Date(0) });
  assert.equal(await recordDelivery(s, { job: "J-1", pr: "https://github.com/o/p/pull/1", stage: "tests", mergedAt: new Date(0) }), id, "once per pull request");
  assert.deepEqual(await deliveredJobIds(s), []);
  await recordDelivery(s, { job: "J-1", pr: "https://github.com/o/p/pull/2", stage: "implementation", mergedAt: new Date(1) });
  assert.deepEqual(await deliveredJobIds(s), ["J-1"]);
  const node = (await s.listNodes({ graph: "exploration", kind: "delivery" })).find((n) => n.payload?.["pr"] === "https://github.com/o/p/pull/2");
  assert.equal(node?.payload?.["final"], true);
});

test("before deliveries were recorded, a job with passing evidence on its tests was built", async () => {
  const s = await productStore(parseProductJobs(GRAPH(BOTH), read));
  for (const [file, job, passed] of [["tests/J-1/a.spec.ts", "J-1", true], ["tests/J-2/a.spec.ts", "J-2", false]] as const) {
    await s.addNode({ id: file, graph: "exploration", kind: "test", title: file, payload: { job } });
    await s.addEdge({ src: file, dst: job, kind: "proves" });
    await s.recordEvidence({ testNode: file, checkType: "integration", passed, runAt: new Date(0), commit: "a".repeat(40), runLink: "l" });
  }
  assert.deepEqual(await deliveredJobIds(s), ["J-1"], "J-2's tests are merged but red: its code is still to come");
});

test("records of a job that left graph.md load, as history, and history is never on the frontier", async () => {
  const F = "tests/J-1/a.spec.ts";
  const records = new Map<string, string>([
    ["nodes.jsonl", [JSON.stringify({ op: "node", node: { id: F, graph: "exploration", kind: "test", title: F, payload: { job: "J-1" } } }),
      JSON.stringify({ op: "node", node: { id: "delivery/J-1/implementation/2", graph: "exploration", kind: "delivery", title: "J-1", payload: { job: "J-1", pr: "https://github.com/o/p/pull/2", stage: "implementation", final: true, mergedAt: "2026-12-24T01:00:00Z" } } })].join("\n") + "\n"],
    ["edges.jsonl", JSON.stringify({ op: "edge", edge: { src: F, dst: "J-1", kind: "proves" } }) + "\n"],
    ["evidence.jsonl", JSON.stringify({ op: "evidence", evidence: { testNode: F, checkType: "integration", passed: true, runAt: "2026-12-24T01:00:00Z", commit: "a".repeat(40), runLink: "l" } }) + "\n"],
  ]);
  const onlyJ2 = "| J-2 | Fix | J-1 | `src/` | open |";
  assert.throws(() => parseProductJobs(GRAPH(onlyJ2), read), /J-1/, "without the records' word, a missing job is an error");
  const jobs = parseProductJobs(GRAPH(onlyJ2), read, { delivered: new Set(["J-1"]) });
  const s = await productStore(jobs, (f) => records.get(f));
  const history = await s.getNode("J-1");
  assert.equal(history?.payload?.["history"], true);
  assert.ok(!(await frontierJobs(s, PRODUCT_CHECKS, new Date())).includes("J-1"));
});

test("the gate records a delivery when it merges a job's tests and its code", () => {
  assert.match(readFileSync(new URL("../../src/gate/job-evidence.ts", import.meta.url), "utf8"), /recordDelivery\(store, \{[^}]*stage: "implementation"/);
  assert.match(readFileSync(new URL("../../src/gate/job-apply-cli.ts", import.meta.url), "utf8"), /recordDelivery\(/);
});
