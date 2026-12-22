// J-113 (ADR-0031 point 7, ADR-0029): the paths a builder read are recorded with the agent's work. Contract:
//   src/build-job/job-patch.ts
//     encodeReads(paths: readonly string[]) -> one base64 line; decodeReads(text) -> string[]: "" is no reads;
//       anything not exactly a list of distinct plain paths (plainPath), at most MAX_READS of them, throws.
//   src/store/agent-work.ts
//     MAX_READS = 200. recordAgentWork(store, { ..., reads? }): reads, when given, are stored with the work; a read that
//       is not a plain path, a path twice, or more than MAX_READS is refused and nothing is written. agentWork(store)
//       gives reads only for work recorded with them.
//   src/gate/agent-work-records.ts agentWorkRecords(o).record({ ..., reads? }): passes them on; a bad list is
//     bad_request and nothing is written. recordWorkLine passes reads on too.
//   src/build-job/build-cli.ts writes the step output reads=<encodeReads(result.reads)> beside patch, and prints the
//     paths read and refused. src/gate/job-apply-cli.ts reads them from READS (absent or empty: none) and records
//     them with the builder's work.
// No network: GitHub is faked (tests/J-106/records-fake.ts). Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { decodeReads, encodeReads } from "../../src/build-job/job-patch.ts";
import { MAX_READS, agentWork, recordAgentWork } from "../../src/store/agent-work.ts";
import { AGENT_WORK_REFUSALS, agentWorkRecords } from "../../src/gate/agent-work-records.ts";
import { roleVersion } from "../../src/run/agent-version.ts";
import { MemoryGraphStore } from "../../src/store/memory.ts";
import { parseProductJobs, productStore } from "../../src/build-job/product-jobs.ts";
import { appOptions, github, GRAPH, PRD, PRD_PATH, PRODUCT, reader, writes } from "../J-106/records-fake.ts";

const M = "us.anthropic.claude-sonnet-4-6";
const AT = new Date("2026-12-21T12:00:00Z");
const READS = ["tests/J-2/board.spec.ts", "src/main.ts"];

test("reads travel from the agent job to the gate as one base64 line, and only plain paths do", () => {
  const line = encodeReads(READS);
  assert.match(line, /^[A-Za-z0-9+/]+={0,2}$/);
  assert.deepEqual(decodeReads(line), READS);
  assert.deepEqual(decodeReads(""), []);
  assert.deepEqual(decodeReads(encodeReads([])), []);
  const enc = (v: unknown) => Buffer.from(JSON.stringify(v), "utf8").toString("base64");
  for (const [name, text] of [
    ["not base64", "not base64!"],
    ["not JSON", Buffer.from("{", "utf8").toString("base64")],
    ["not a list", enc({ paths: READS })],
    ["not a string", enc([1])],
    ["dot-dot", enc(["../etc/passwd"])],
    ["hidden", enc([".github/workflows/ci.yml"])],
    ["twice", enc(["src/a.ts", "src/a.ts"])],
    ["too many", enc(Array.from({ length: MAX_READS + 1 }, (_, i) => `src/f${i}.ts`))],
  ] as const) {
    assert.throws(() => decodeReads(text), Error, name);
  }
  assert.equal(MAX_READS, 200);
});

test("a record of agent work carries the paths read, and work recorded without them has none", async () => {
  const s = new MemoryGraphStore();
  const v = roleVersion("implementer", M);
  await recordAgentWork(s, { role: "implementer", agentVersion: v, jobs: ["J-4"], what: "code pull request", at: AT, reads: READS });
  await recordAgentWork(s, { role: "implementer", agentVersion: v, jobs: ["J-4"], what: "code pull request", at: AT });
  const work = await agentWork(s);
  assert.deepEqual(work[0]!.reads, READS);
  assert.equal(Object.hasOwn(work[1]!, "reads"), false);
});

test("bad reads are refused and nothing is written", async () => {
  const s = new MemoryGraphStore();
  const good = { role: "implementer" as const, agentVersion: roleVersion("implementer", M), jobs: ["J-4"], what: "code pull request", at: AT };
  for (const [name, reads] of [
    ["dot-dot", ["../x"]], ["hidden", [".github/x.yml"]], ["twice", ["a.ts", "a.ts"]], ["not a string", [3]],
    ["too many", Array.from({ length: MAX_READS + 1 }, (_, i) => `f${i}.ts`)],
  ] as const) {
    await assert.rejects(recordAgentWork(s, { ...good, reads: reads as any }), Error, name);
  }
  assert.equal((await s.listNodes({ graph: "exploration" })).length, 0);
});

test("the gate records the paths read with the builder's work, in the product's records", async () => {
  const jobs = parseProductJobs(GRAPH, (p) => (p === PRD_PATH ? PRD : undefined));
  const g = github();
  const r = await agentWorkRecords(appOptions(g)).record({ repository: PRODUCT, role: "implementer", modelId: M, jobs: ["J-1"], what: "code pull request", reads: READS });
  assert.ok(r.ok, JSON.stringify(r));
  const work = await agentWork(await productStore(jobs, reader(g.recordsFiles())));
  assert.deepEqual(work[0]!.reads, READS);

  const g2 = github();
  const bad = await agentWorkRecords(appOptions(g2)).record({ repository: PRODUCT, role: "implementer", modelId: M, jobs: ["J-1"], what: "code pull request", reads: ["../x"] });
  assert.equal(!bad.ok && bad.reason, AGENT_WORK_REFUSALS.badRequest);
  assert.deepEqual(writes(g2), []);
});

test("the agent job hands the reads on, and the gate's job records them with the builder's work", () => {
  const build = readFileSync("src/build-job/build-cli.ts", "utf8");
  assert.match(build, /reads=\$\{encodeReads\(/);
  assert.match(build, /refusedReads/);
  const apply = readFileSync("src/gate/job-apply-cli.ts", "utf8");
  assert.match(apply, /decodeReads\(env\["READS"\] \?\? ""\)/);
  assert.match(apply, /recordWorkLine\([\s\S]*reads/);
});
