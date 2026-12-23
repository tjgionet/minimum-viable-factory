// J-128 (ADR-0042 points 5 and 6): the graph lists its gaps and overlaps, by code.
//   src/planning/gaps.ts
//     criteriaWithoutTests(store) -> criteria (not replaced) whose job has no proving test
//     testsWithoutCriteria(store) -> test nodes that prove no job in the graph
//     adrFixes(text) -> the decision on an ADR's "Fixes:" line, lowercased, or undefined
//     adrOverlaps([{ file, text }]) -> groups of ADRs naming the same decision
//   The factory's own current ADRs have no overlap (checked here, on every change).
//   src/measure/product-measures-cli.ts prints a product's gaps.
// No network calls. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { adrFixes, adrOverlaps, criteriaWithoutTests, testsWithoutCriteria } from "../../src/planning/gaps.ts";
import { parseProductJobs, productStore } from "../../src/build-job/product-jobs.ts";
import { GRAPH, PRD, PRD_PATH } from "../J-103/tictactoe.ts";

const JOBS = parseProductJobs(GRAPH, (p) => (p === PRD_PATH ? PRD : undefined));

test("criteria with no test, and tests with no criterion, are listed", async () => {
  const store = await productStore(JOBS);
  for (const [id, job] of [["tests/J-1/a.test.ts", "J-1"], ["tests/J-9/x.test.ts", "J-9"]] as const) {
    await store.addNode({ id, graph: "exploration", kind: "test", title: id, payload: { job } });
    if (job === "J-1") await store.addEdge({ src: id, dst: job, kind: "proves" });
  }
  const noTest = await criteriaWithoutTests(store);
  assert.ok(!noTest.some((c) => c.startsWith("J-1#")), "J-1 has a test");
  assert.ok(noTest.includes("J-2#1") && noTest.includes("J-6#1"));
  assert.deepEqual(await testsWithoutCriteria(store), ["tests/J-9/x.test.ts"]);
});

test("a replaced criterion is not a gap", async () => {
  const store = await productStore(JOBS);
  await store.addEdge({ src: "J-3#1", dst: "J-2#1", kind: "supersedes" });
  assert.ok(!(await criteriaWithoutTests(store)).includes("J-2#1"));
});

test("ADRs that fix the same decision are an overlap", () => {
  assert.equal(adrFixes("# ADR\n\nFixes: How tests may change\n"), "how tests may change");
  assert.equal(adrFixes("# ADR\n"), undefined);
  assert.deepEqual(adrOverlaps([
    { file: "ADR-0050-a.md", text: "Fixes: how tests may change" },
    { file: "ADR-0051-b.md", text: "Fixes: How tests may change" },
    { file: "ADR-0052-c.md", text: "Fixes: where records live" },
    { file: "ADR-0053-d.md", text: "no line" },
  ]), [["ADR-0050-a.md", "ADR-0051-b.md"]]);
});

test("the factory's own current ADRs do not overlap", () => {
  const dir = new URL("../../adr/", import.meta.url);
  const adrs = readdirSync(dir).filter((f) => /^ADR-[0-9]{4}-.*\.md$/.test(f)).map((file) => ({ file, text: readFileSync(new URL(file, dir), "utf8") }));
  assert.ok(adrs.length > 30);
  assert.deepEqual(adrOverlaps(adrs), []);
});

test("the product measures print the product's gaps", () => {
  const cli = readFileSync(new URL("../../src/measure/product-measures-cli.ts", import.meta.url), "utf8");
  assert.match(cli, /criteriaWithoutTests\(store\)/);
  assert.match(cli, /testsWithoutCriteria\(store\)/);
});
