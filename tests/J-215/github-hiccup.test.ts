// J-215 (ADR-0004, ADR-0022): a passing fault at GitHub does not lose a record. The failure that led to it: the run records of
// two of Pong's paid attempts were not written, because GitHub answered 422 and then 500 when asked to make the new tree.
//   src/store/github-records.ts  appendRecords(call, { ..., wait? }) asks again, three times in all, when GitHub fails (5xx)
//     at a read, a new tree or a new commit, or refuses a new tree (422). None of these changes the records: only moving
//     the branch does, so that is never asked twice. wait(ms) is awaited in between.
// No network. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { appendRecords } from "../../src/store/github-records.ts";
import { MemoryGraphStore } from "../../src/store/memory.ts";

/** A records branch whose answers fail as told: "<METHOD> <what>" to the statuses given before it answers. */
function branch(fail: Record<string, number[]>) {
  const asked: string[] = [];
  const left = structuredClone(fail);
  const call = async (path: string, init: { method?: string; body?: unknown } = {}) => {
    const what = `${init.method ?? "GET"} ${path.split("?")[0]!.split("/").slice(1, 3).join("/")}`;
    asked.push(what);
    const status = left[what]?.shift();
    if (status !== undefined) return new Response("{}", { status });
    if (what === "GET git/ref") return Response.json({ object: { sha: "head" } });
    if (what === "GET git/commits") return Response.json({ tree: { sha: "tree" } });
    if (what === "GET git/trees") return Response.json({ tree: [] });
    return Response.json({ sha: "new" });
  };
  return { call, count: (what: string) => asked.filter((a) => a === what).length };
}
const waits: number[] = [];
const append = (b: ReturnType<typeof branch>) => appendRecords(b.call, {
  message: "m", open: async () => new MemoryGraphStore(), wait: async (ms) => { waits.push(ms); },
  change: (s) => s.addNode({ id: "n", graph: "exploration", kind: "finding", title: "t", payload: {} }),
});

test("a record is written when GitHub fails and then answers", async () => {
  for (const [what, statuses] of [["POST git/trees", [500, 422]], ["POST git/trees", [422]], ["POST git/commits", [502]], ["GET git/ref", [503]], ["GET git/trees", [500, 500]]] as [string, number[]][]) {
    waits.length = 0;
    const b = branch({ [what]: statuses });
    assert.equal((await append(b)).commit, "new", what);
    assert.equal(b.count(what), statuses.length + 1, what);
    assert.equal(b.count("PATCH git/refs"), 1, "the branch moves once");
    assert.ok(waits.length === statuses.length && waits.every((ms) => ms > 0), "it waits before each");
  }
});

test("it gives up after three, and says what failed", async () => {
  const b = branch({ "POST git/trees": [500, 500, 500, 500] });
  await assert.rejects(append(b), /new tree \(500\)/);
  assert.equal(b.count("POST git/trees"), 3);
  assert.equal(b.count("PATCH git/refs"), 0);
});

test("moving the branch is never asked twice, and a plain refusal is not asked again", async () => {
  const moved = branch({ "PATCH git/refs": [500] });
  await assert.rejects(append(moved), /moving factory-state \(500\)/);
  assert.equal(moved.count("PATCH git/refs"), 1, "it may have landed");
  const denied = branch({ "POST git/trees": [403] });
  await assert.rejects(append(denied), /\(403\)/);
  assert.equal(denied.count("POST git/trees"), 1);
});
