// J-267 (ADR-0021, ADR-0049): the console's page is computed quickly from a product's records. What made it take 15 to 25 seconds was
// reading: each look-up in the store went through, and copied, far more than it returned. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { MemoryGraphStore } from "../../src/store/memory.ts";
import { REFUSED_ATTEMPT, refusedAttempts } from "../../src/store/attempts.ts";
import { factoryConsole } from "../../infra/stacks/factory-console.ts";

const AT = new Date("2026-12-31T12:00:00Z");
async function store(tests: number, runs: number): Promise<MemoryGraphStore> {
  const s = new MemoryGraphStore();
  await s.addNode({ id: "J-1", graph: "prd", kind: "job" });
  for (let t = 0; t < tests; t++) {
    await s.addNode({ id: `t${t}`, graph: "exploration", kind: "test" });
    await s.addEdge({ src: `t${t}`, dst: "J-1", kind: "proves" });
    for (let r = 0; r < runs; r++) await s.recordEvidence({ testNode: `t${t}`, checkType: "integration", runAt: AT, passed: true, criteria: ["J-1#1"] });
  }
  return s;
}
/** The quickest of several tries, in milliseconds: what else the computer does can only slow one down. */
async function quickest(work: () => Promise<unknown>): Promise<number> {
  let best = Infinity;
  for (let i = 0; i < 7; i++) { const t = performance.now(); for (let k = 0; k < 200; k++) await work(); best = Math.min(best, performance.now() - t); }
  return best;
}

test("[J-267#1] looking up one test's evidence or edges, or one kind of node, does not take longer because there are many others", async () => {
  const few = await store(20, 1), many = await store(40_000, 1);
  for (const s of [few, many]) await s.addNode({ id: "d", graph: "exploration", kind: "delivery" });
  const ways: Record<string, (s: MemoryGraphStore) => Promise<unknown>> = {
    evidence: (s) => s.listEvidence("t7"), "edges from": (s) => s.listEdges({ kind: "proves", src: "t7" }), "edges to": (s) => s.listEdges({ dst: "t7" }), kind: (s) => s.listNodes({ graph: "exploration", kind: "delivery" }),
  };
  for (const [name, way] of Object.entries(ways)) {
    const a = await quickest(() => way(few)), b = await quickest(() => way(many));
    const said = `${name}: ${a.toFixed(2)} ms with 20 tests, ${b.toFixed(2)} ms with 40,000`;
    assert.ok(b < Math.max(a, 0.5) * 10, said);
  }
});

test("[J-267#2] what a look-up returns is the caller's own: changing it, however deep, changes nothing in the store", async () => {
  const s = await store(1, 1), given = { list: [{ deep: "a" }], none: undefined, when: AT };
  await s.addNode({ id: "n", graph: "exploration", kind: "note", payload: given });
  given.list[0]!.deep = "changed";
  const read = async () => (await s.getNode("n"))!.payload as any;
  const first = await read();
  assert.deepStrictEqual(first as unknown, { list: [{ deep: "a" }], none: undefined, when: AT });
  first.list[0].deep = "changed"; first.when.setTime(0); (await s.listNodes({ kind: "note" }))[0]!.payload!["list"] = [];
  const e = (await s.listEvidence("t0"))[0]!;
  e.runAt.setTime(0); e.criteria!.push("x"); e.passed = false;
  (await s.listEdges({ src: "t0" }))[0]!.dst = "x";
  assert.deepStrictEqual(await read(), { list: [{ deep: "a" }], none: undefined, when: AT });
  assert.deepStrictEqual(await s.listEvidence("t0"), [{ testNode: "t0", checkType: "integration", runAt: AT, passed: true, criteria: ["J-1#1"] }]);
  assert.deepStrictEqual(await s.listEdges({ src: "t0" }), [{ src: "t0", dst: "J-1", kind: "proves" }]);
});

test("[J-267#3] every look-up returns what a search through everything would, in the order it was added", async () => {
  const s = new MemoryGraphStore(), nodes = ["a", "b", "c", "d"], edges: any[] = [];
  for (const [i, id] of nodes.entries()) await s.addNode({ id, graph: i % 2 ? "prd" : "exploration", kind: i < 3 ? "test" : "job" });
  for (const src of nodes) for (const dst of nodes) for (const kind of ["proves", "serves"] as const) { edges.push({ src, dst, kind }); await s.addEdge({ src, dst, kind }); }
  for (const q of [{}, { src: "b" }, { dst: "c" }, { src: "b", dst: "c" }, { kind: "serves" as const }, { kind: "proves" as const, src: "a" }, { kind: "proves" as const, dst: "d", src: "a" }, { src: "none" }]) {
    assert.deepStrictEqual(await s.listEdges(q), edges.filter((e) => Object.entries(q).every(([k, v]) => e[k] === v)), JSON.stringify(q));
  }
  const ids = async (q: any) => (await s.listNodes(q)).map((n) => n.id);
  assert.deepStrictEqual([await ids({}), await ids({ kind: "test" }), await ids({ graph: "prd" }), await ids({ graph: "prd", kind: "test" }), await ids({ kind: "none" })], [nodes, ["a", "b", "c"], ["b", "d"], ["b"], []]);
  await s.setStatus("a", "done" as any);
  assert.equal((await s.listNodes({ kind: "test" }))[0]!.status, "done");
});

test("[J-267#4] a job's refused attempts are found without copying the records of other kinds", async () => {
  const s = await store(1, 0), asked: any[] = [], list = s.listNodes.bind(s);
  const note = (id: string, kind: string, at: string) => s.addNode({ id, graph: "exploration", kind, payload: { jobId: "J-1", reason: "r", detail: "d", at } });
  await note("r1", REFUSED_ATTEMPT, "2026-12-01T00:00:00.000Z"); await note("r2", REFUSED_ATTEMPT, "2026-12-03T00:00:00.000Z");
  s.listNodes = async (q) => { asked.push(q); return list(q); };
  assert.deepEqual((await refusedAttempts(s, "J-1")).map((r) => r.id), ["r1", "r2"]);
  assert.ok(asked.length > 0 && asked.every((q) => q.kind !== undefined), JSON.stringify(asked));
});

test("[J-267#5] the console has at least one whole processor", () => {
  const t = factoryConsole({ region: "us-east-1", accountId: "123456789012", modelIds: ["arn:aws:bedrock:us-east-1::foundation-model/anthropic.claude-sonnet-4-6"], frontReservedConcurrency: 2 });
  assert.ok(Number(t.Resources["FrontFunction"]!.Properties["MemorySize"]) >= 1769, "Lambda gives one processor at 1,769 MB");
});
