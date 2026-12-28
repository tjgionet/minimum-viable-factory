// J-219 (ADR-0054 points 3, 4 and 5): a job's tests and its code reach a product's main in one merge, after every check has
// passed on exactly what main will then hold. The tests are still written first, and locked once the gate accepts them.
//   src/store/held-tests.ts  heldTests(store): the accepted tests that wait for their code, each at its commit
//   src/store/deliveries.ts  recordDelivery({ ..., held: { commit, sha256 } }): how the gate records that it accepted them
//   src/gate/job-writer.ts   jobWriter({ ..., whole: { updated, wait? } }): accepted tests are not merged; the code's pull request
//     carries them; a main that moved is taken in and tested again; what no longer fits is refused "clash", not a try
//   src/gate/merge-lock.ts   mergeLock: one gate at a time merges; a lock left by one that died is taken away
//   src/build-job/git-snapshot.ts  gitSnapshot(repository, { held }): the coder reads the accepted tests with main
// No network: GitHub is faked (fake.ts), with real commits and merges. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { gitSnapshot } from "../../src/build-job/git-snapshot.ts";
import { heldIn } from "../../src/build-job/held.ts";
import type { JobPatch } from "../../src/build-job/job-patch.ts";
import { testsHash } from "../../src/gate/attempt-fact.ts";
import { earlyPassCheck } from "../../src/gate/early-pass.ts";
import { jobEvidence } from "../../src/gate/job-evidence.ts";
import { JOB_WRITER_REFUSALS, jobWriter } from "../../src/gate/job-writer.ts";
import { LOCK_BRANCH, LOCK_MS } from "../../src/gate/merge-lock.ts";
import { productRecords } from "../../src/gate/product-records.ts";
import { COUNTED_REFUSALS } from "../../src/store/attempts.ts";
import { recordDelivery } from "../../src/store/deliveries.ts";
import { heldTests } from "../../src/store/held-tests.ts";
import { MemoryGraphStore } from "../../src/store/memory.ts";
import { reviewHolds } from "../../src/reviewer/rounds.ts";
import { T0 } from "../J-106/records-fake.ts";
import { BASE, FAILS, J1_FILE, PASSES, PRODUCT, product, TESTS_TEXT } from "./fake.ts";

const link = (n: number) => `https://github.com/${PRODUCT}/pull/${n}`;
const TESTS: JobPatch = { repository: PRODUCT, job: "J-1", stage: "tests", baseSha: BASE, title: "J-1: tests", files: [{ path: J1_FILE, content: TESTS_TEXT }] };
const CODE: JobPatch = { repository: PRODUCT, job: "J-1", stage: "implementation", baseSha: BASE, title: "J-1: implementation", files: [{ path: "src/main.ts", content: "export const ready = true;\n" }] };

/** The product with J-1's tests accepted, and the gate that merges whole jobs. */
async function accepted(main: Record<string, string> = {}) {
  const p = product(main);
  const updated: string[] = [];
  const gate = () => jobWriter({ ...p.app, whole: { updated: async (pr) => { updated.push(pr); }, wait: async () => {} } });
  const w = gate();
  const pr = await w.apply(TESTS);
  const r = await w.merge(pr, TESTS);
  assert.ok(r.status === "merged", JSON.stringify(r));
  const records = productRecords(p.app);
  await records.append(await records.open(PRODUCT), "tests", (s) => recordDelivery(s, { stage: "tests", job: "J-1", pr, mergedAt: T0, held: { commit: r.sha, sha256: testsHash(TESTS.files) } }));
  return { p, updated, gate, heldAt: r.sha, records };
}

test("accepted tests stay off main, and then arrive with the job's code in one merge", async () => {
  const { p, gate, heldAt } = await accepted();
  assert.equal(p.refs["main"], BASE, "main is not touched by tests alone");
  assert.equal(p.on(heldAt)[J1_FILE], TESTS_TEXT);
  const w = gate();
  const pr = await w.apply(CODE);
  assert.equal(p.on(p.tip(2))[J1_FILE], TESTS_TEXT, "the code's pull request carries them");
  assert.equal((await w.merge(pr, CODE)).status, "pending", "its checks have not run");
  p.checks[p.tip(2)] = PASSES;
  const r = await w.merge(pr, CODE);
  assert.equal(r.status, "merged", JSON.stringify(r));
  assert.deepEqual([p.on("main")[J1_FILE], p.on("main")["src/main.ts"], p.merges.length], [TESTS_TEXT, "export const ready = true;\n", 1]);
  assert.equal(p.refs[LOCK_BRANCH], undefined, "the lock is freed");
});

test("accepted tests are locked: they are not replaced, and code comes only with the ones that were accepted", async () => {
  const { p, gate, heldAt } = await accepted();
  await assert.rejects(gate().apply({ ...TESTS, files: [{ path: J1_FILE, content: `${TESTS_TEXT}// again\n` }] }), new RegExp(JOB_WRITER_REFUSALS.testsLocked));
  await assert.rejects(gate().apply({ ...CODE, files: [{ path: J1_FILE, content: "// weaker\n" }] }), new RegExp(JOB_WRITER_REFUSALS.badPatch));
  const w = gate();
  const pr = await w.apply(CODE);
  p.refs[p.pulls[1]!.head] = p.commit({ ...p.on(p.tip(2)), [J1_FILE]: "// weaker\n" }, [p.tip(2)]);
  p.checks[p.tip(2)] = PASSES;
  assert.equal(((await w.merge(pr, CODE)) as { reason?: string }).reason, JOB_WRITER_REFUSALS.notTheGatePr);
  p.on(heldAt)[J1_FILE] = "// not what was accepted\n";
  await assert.rejects(gate().apply({ ...CODE, title: "again", files: [{ path: "src/main.ts", content: "2\n" }] }), /not the ones that were accepted/);
  await assert.rejects(jobWriter({ ...product().app, whole: { updated: async () => {} } }).apply(CODE), new RegExp(JOB_WRITER_REFUSALS.noTests), "none accepted: no code");
});

test("when main moves, it is taken in and every check runs again on both before the merge", async () => {
  const { p, updated, gate } = await accepted();
  const w = gate();
  const pr = await w.apply(CODE);
  const first = p.tip(2);
  p.checks[first] = PASSES;
  const moved = p.moveMain({ "src/other.ts": "another job\n" });
  assert.equal((await w.merge(pr, CODE)).status, "pending");
  assert.notEqual(p.tip(2), first);
  assert.deepEqual(updated, [pr], "the gate posts its own check on the new commit");
  assert.equal((await w.merge(pr, CODE)).status, "pending", "a pass on the old main does not count");
  assert.equal(p.merges.length, 0);
  p.checks[p.tip(2)] = PASSES;
  assert.equal((await w.merge(pr, CODE)).status, "merged");
  assert.equal(p.merges[0]!.onto, moved);
  assert.equal(p.on("main")["src/other.ts"], "another job\n");
  assert.deepEqual(p.on("main"), p.on(p.merges[0]!.head), "main holds exactly what was tested");
});

test("code whose agent read an older main is still taken, tested with the new one", async () => {
  const { p, gate } = await accepted();
  p.moveMain({ "src/other.ts": "another job\n" });
  const w = gate();
  const pr = await w.apply(CODE);
  p.checks[p.tip(2)] = PASSES;
  assert.equal((await w.merge(pr, CODE)).status, "pending");
  p.checks[p.tip(2)] = PASSES;
  assert.equal((await w.merge(pr, CODE)).status, "merged");
  const elsewhere = p.commit({ ...p.on("main") }, []);
  await assert.rejects(gate().apply({ ...CODE, baseSha: elsewhere }), new RegExp(JOB_WRITER_REFUSALS.mainMoved), "a commit that main never held");
});

test("a job that no longer fits main is refused as a clash, which is not one of its tries; a failure of its own is", async () => {
  const same = { ...CODE, files: [{ path: "src/app.ts", content: "one\nTWO\n" }] };
  const conflict = await accepted();
  const w = conflict.gate();
  const pr = await w.apply(same);
  conflict.p.checks[conflict.p.tip(2)] = PASSES;
  conflict.p.moveMain({ "src/app.ts": "ONE\ntwo\n" });
  assert.equal(((await w.merge(pr, same)) as { reason?: string }).reason, "clash", "both changed one file");

  const breaks = await accepted();
  const w2 = breaks.gate();
  const pr2 = await w2.apply(CODE);
  breaks.p.checks[breaks.p.tip(2)] = PASSES;
  breaks.p.moveMain({ "src/other.ts": "another job\n" });
  await w2.merge(pr2, CODE);
  breaks.p.checks[breaks.p.tip(2)] = FAILS;
  assert.equal(((await w2.merge(pr2, CODE)) as { reason?: string }).reason, "clash", "it passed, and fails only with the other job");
  assert.ok(!COUNTED_REFUSALS.includes("clash"));

  const own = await accepted();
  const w3 = own.gate();
  const pr3 = await w3.apply(CODE);
  own.p.checks[own.p.tip(2)] = FAILS;
  own.p.moveMain({ "src/other.ts": "another job\n" });
  assert.equal(((await w3.merge(pr3, CODE)) as { reason?: string }).reason, JOB_WRITER_REFUSALS.checkFailed, "it failed on the main it was built on");
});

test("two gates never merge at the same time, and main is looked at again under the lock", async () => {
  const { p, gate } = await accepted();
  const w = gate();
  const pr = await w.apply(CODE);
  p.checks[p.tip(2)] = PASSES;
  const lock = (age: number) => { p.refs[LOCK_BRANCH] = p.commit(p.on("main"), [], `merging ${new Date(T0.getTime() - age).toISOString()} x`); };
  lock(1000);
  assert.equal((await w.merge(pr, CODE)).status, "pending");
  assert.ok(p.refs[LOCK_BRANCH] !== undefined && p.merges.length === 0, "another gate's lock is left alone");
  lock(LOCK_MS + 1000);
  p.before.push({ path: /^PUT .*merge/, run: () => assert.fail("merged a main that moved") }, { path: /^POST \/git\/refs$/, run: () => { p.moveMain({ "src/other.ts": "another job\n" }); } });
  assert.equal((await w.merge(pr, CODE)).status, "pending", "main moved while the lock was being taken");
  assert.equal(p.refs[LOCK_BRANCH], undefined, "one left by a gate that died is taken away");
  p.before.length = 0;
  assert.equal((await w.merge(pr, CODE)).status, "pending");
  p.checks[p.tip(2)] = PASSES;
  assert.equal((await w.merge(pr, CODE)).status, "merged");
});

test("the merge is the job's delivery and its evidence, with its tests' files, and nothing is held any more", async () => {
  const { p, gate, records } = await accepted();
  const w = gate();
  const pr = await w.apply(CODE);
  p.checks[p.tip(2)] = PASSES;
  assert.equal((await w.merge(pr, CODE)).status, "merged");
  const ev = await jobEvidence(p.app).record({ repository: PRODUCT, pr: "2", job: "J-1" });
  assert.ok(ev.ok, JSON.stringify(ev));
  assert.deepEqual([...new Set(ev.recorded.map((e) => e.testNode))], [J1_FILE]);
  assert.equal((await heldTests(await records.store(await records.open(PRODUCT)))).size, 0);
  assert.equal(pr, link(2));
});

test("accepted tests hold their job from review, as tests on main do, and the ones accepted last count", async () => {
  const s = new MemoryGraphStore();
  await s.addNode({ id: "J-1", graph: "prd", kind: "job", title: "one" });
  const at = (m: number) => new Date(Date.UTC(2026, 11, 28, 10, m));
  await recordDelivery(s, { stage: "tests", job: "J-1", pr: link(1), mergedAt: at(1) });
  assert.equal((await heldTests(s)).size, 0, "tests that were merged, as before");
  await recordDelivery(s, { stage: "tests", job: "J-1", pr: link(2), mergedAt: at(2), held: { commit: "b".repeat(40), sha256: "2" } });
  await recordDelivery(s, { stage: "tests", job: "J-1", pr: link(3), mergedAt: at(3), held: { commit: "c".repeat(40), sha256: "3" } });
  assert.deepEqual((await heldTests(s)).get("J-1"), { job: "J-1", commit: "c".repeat(40), pr: link(3), sha256: "3" });
  assert.equal((await reviewHolds(s, ["J-1"], new Set())).held.get("J-1"), "tested");
});

test("whether the tests failed before the code is judged where they were accepted", async () => {
  const { p, heldAt } = await accepted();
  const ask = () => earlyPassCheck({ call: async (path) => p.app.fetch(`https://api.github.com/repos/${PRODUCT}${path}`), job: "J-1", heldAt, readReports: async () => ({ ok: true, files: { "unit.txt": `fail ${J1_FILE}\n` } }) });
  assert.equal((await ask()).status, "pending");
  p.checks[heldAt] = FAILS;
  assert.equal((await ask()).status, "clear");
  p.checks[heldAt] = PASSES;
  const r = await ask();
  assert.deepEqual([r.status, r.status === "detected" && r.commit], ["detected", heldAt]);
});

test("the coder reads main with the job's accepted tests; tests that are on main come before them", async () => {
  const dir = mkdtempSync(join(tmpdir(), "held-"));
  const git = (...a: string[]) => execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@example.com", ...a], { encoding: "utf8" }).trim();
  const put = (path: string, text: string) => { mkdirSync(dirname(join(dir, path)), { recursive: true }); writeFileSync(join(dir, path), text); };
  try {
    git("init", "--quiet", "--initial-branch", "main");
    put("src/a.ts", "a\n"); put("tests/J-2/b.test.ts", "// on main\n");
    git("add", "."); git("commit", "--quiet", "-m", "main");
    const sha = git("rev-parse", "HEAD");
    git("checkout", "--quiet", "-b", "tests");
    put(J1_FILE, TESTS_TEXT); put("tests/J-2/b.test.ts", "// held\n"); put("src/a.ts", "not taken\n");
    git("add", "."); git("commit", "--quiet", "-m", "tests");
    const commit = git("rev-parse", "HEAD");
    git("config", "uploadpack.allowAnySHA1InWant", "true"); git("checkout", "--quiet", "main");
    const s = gitSnapshot(PRODUCT, { url: `file://${dir}`, held: [{ job: "J-1", commit }, { job: "J-2", commit }] });
    try {
      assert.equal(s.sha, sha, "it is main's commit");
      assert.deepEqual([s.read(J1_FILE), s.read("tests/J-2/b.test.ts"), s.read("src/a.ts")], [TESTS_TEXT, "// on main\n", "a\n"]);
      assert.ok(s.paths.includes(J1_FILE));
    } finally { s.dispose(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
  const node = JSON.stringify({ op: "node", node: { id: "delivery/J-1/tests/2", graph: "exploration", kind: "delivery", title: "t", status: "open", payload: { job: "J-1", pr: link(2), stage: "tests", final: false, mergedAt: T0.toISOString(), heldAt: "b".repeat(40), testsSha256: "2" } } });
  assert.deepEqual((await heldIn(new Map([["nodes.jsonl", `${node}\n`]]))).map((h) => [h.job, h.commit]), [["J-1", "b".repeat(40)]]);
});
