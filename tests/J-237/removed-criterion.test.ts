// J-237 (ADR-0045 points 4 and 7): a criterion that a revision removed is asked for nowhere. Found with Pong v3
// (https://github.com/tjgionet/minimum-viable-factory/actions/runs/52510284939): J-17's list went from four criteria to two, a
// closed challenge still named the fourth, and no job's code could merge: "J-17#4 is not proven: no test names it".
//   src/proof/check.ts    proofVerdict
//   src/planning/gaps.ts  criteriaWithoutTests, criterionColours
// No network. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { criteriaWithoutTests, criterionColours } from "../../src/planning/gaps.ts";
import { proofVerdict } from "../../src/proof/check.ts";
import { MemoryGraphStore } from "../../src/store/memory.ts";

const NOW = new Date("2026-12-29T12:00:00Z");

test("a criterion a revision removed holds nothing back, and one that is there still does", async () => {
  const s = new MemoryGraphStore();
  await s.addNode({ id: "J-17", graph: "prd", kind: "job", title: "Speed" });
  await s.addNode({ id: "J-17#1", graph: "prd", kind: "criterion", title: "One speed", payload: { job: "J-17", text: "One speed" } });
  await s.addEdge({ src: "J-17", dst: "J-17#1", kind: "pursues" });
  // As src/build-job/product-store.ts loads a criterion that only an old challenge names (J-185).
  await s.addNode({ id: "J-17#4", graph: "prd", kind: "criterion", title: "J-17#4", status: "superseded", payload: { history: true } });
  assert.deepEqual((await proofVerdict(s, ["integration"], NOW)).summary, ["J-17#1 is not proven: no test names it"]);
  assert.equal((await proofVerdict(s, ["integration"], NOW, { allowRed: new Set(["J-17#1"]) })).green, true);
  assert.deepEqual(await criteriaWithoutTests(s), ["J-17#1"]);
  assert.deepEqual([...(await criterionColours(s)).keys()], ["J-17#1"]);
});
