// J-115 (ADR-0033; kit E9, interim control): a job whose implementation the gate refused three times is escalated to
// the owner, not retried. Code counts the refused attempts in the product's records. After three, the frontier no
// longer picks the job, and the owner's list (the status page) shows it with the refusals and their reasons. The
// owner's send-back of the job, with a reason, resets the count: a test fix or a dismissal of the escalation is
// recorded as a send-back whose reason says so.
//   src/store/attempts.ts
//     REFUSED_ATTEMPT = "refused-attempt"; COUNTED_REFUSALS = ["check_failed", "bad_patch"]
//       (the gate's refusals of the agent's own work; a main that moved, or a check still running, is no attempt)
//     recordRefusedAttempt(store, { job, reason, detail, pr?, at }) -> the record's ID. Throws, writing nothing, for a
//       job not in the product's graph or a reason not in COUNTED_REFUSALS.
//     refusedAttempts(store, job) -> [{ id, reason, detail, pr?, at (ISO) }], oldest first: those recorded after the
//       owner's latest send-back of the job (src/reviewer/rounds.ts SEND_BACK_RECORD), all of them if none.
//     escalatedJobs(store) -> [{ job, refusals }] for each job with ATTEMPT_LIMIT (3) or more, in job order.
//   src/coordinator/frontier.ts frontierJobs skips an escalated job.
//   src/reviewer/rounds.ts sendBack also accepts an escalated job (tests on main or not); the same owner and reason
//     rules apply, and a job neither waiting nor escalated is still refused not_waiting.
//   src/console/status.ts JobStatus.refusedAttempts: the job's refusedAttempts; renderStatus marks an escalated job's
//     element data-escalated="true" and lists each refusal's reason and detail.
// No network calls. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { COUNTED_REFUSALS, escalatedJobs, recordRefusedAttempt, REFUSED_ATTEMPT, refusedAttempts } from "../../src/store/attempts.ts";
import { frontierJobs } from "../../src/coordinator/frontier.ts";
import { SEND_BACK_REFUSALS, sendBack } from "../../src/reviewer/rounds.ts";
import { renderStatus, statusFromRecords } from "../../src/console/status.ts";
import { productStore, type ProductJob } from "../../src/build-job/product-jobs.ts";
import { FileGraphStore } from "../../src/store/file.ts";
import type { CheckType, GraphStore } from "../../src/store/graph-store.ts";

const CHECKS: CheckType[] = ["integration", "type_check"];
const NOW = new Date("2026-12-21T18:00:00Z");
const at = (minute: number) => new Date(Date.UTC(2026, 11, 21, 12, minute));
const OWNER = "tjgionet";
const PR = (n: number) => `https://github.com/tjgionet/tictactoe/pull/${n}`;
const job = (id: string, requires: string[] = []): ProductJob => ({ id, title: `job ${id}`, requires, anchors: ["src/"], criteria: [] });

async function refuse(s: GraphStore, id: string, n: number, minute: number) {
  return recordRefusedAttempt(s, { job: id, reason: n % 2 === 0 ? "check_failed" : "bad_patch", detail: `attempt ${n}: check test ended failure`, pr: PR(40 + n), at: at(minute) });
}

test("a job with three recorded refusals is not on the frontier and is on the owner's list; after a send-back it is picked again", async () => {
  const s = await productStore([job("J-11"), job("J-12")]);
  assert.deepEqual(await frontierJobs(s, CHECKS, NOW), ["J-11", "J-12"]);
  await refuse(s, "J-11", 1, 1);
  await refuse(s, "J-11", 2, 2);
  assert.deepEqual(await frontierJobs(s, CHECKS, NOW), ["J-11", "J-12"], "two refusals: retried");
  assert.deepEqual(await escalatedJobs(s), []);

  await refuse(s, "J-11", 3, 3);
  assert.deepEqual(await frontierJobs(s, CHECKS, NOW), ["J-12"], "three: not picked again");
  const list = await escalatedJobs(s);
  assert.deepEqual(list.map((e) => e.job), ["J-11"]);
  assert.deepEqual(list[0]!.refusals.map((r) => [r.reason, r.detail, r.pr, r.at]), [
    ["bad_patch", "attempt 1: check test ended failure", PR(41), at(1).toISOString()],
    ["check_failed", "attempt 2: check test ended failure", PR(42), at(2).toISOString()],
    ["bad_patch", "attempt 3: check test ended failure", PR(43), at(3).toISOString()],
  ]);

  // The job's tests are on main, so it is not waiting on review challenges; escalated, it can still be sent back.
  const sent = await sendBack(s, "J-11", { by: OWNER, reason: "fixed tests/J-11/turn.spec.ts in tictactoe#62", at: at(4) }, { owner: OWNER, tested: new Set(["J-11"]) });
  assert.ok(sent.ok, JSON.stringify(sent));
  assert.deepEqual(await frontierJobs(s, CHECKS, NOW), ["J-11", "J-12"]);
  assert.deepEqual(await escalatedJobs(s), []);
  assert.deepEqual(await refusedAttempts(s, "J-11"), []);

  // Counting starts again from the send-back.
  await refuse(s, "J-11", 4, 5);
  assert.deepEqual((await refusedAttempts(s, "J-11")).map((r) => r.pr), [PR(44)]);
});

test("only the owner sends a job back, with a reason; a job neither escalated nor waiting is refused", async () => {
  const s = await productStore([job("J-11"), job("J-12")]);
  for (const n of [1, 2, 3]) await refuse(s, "J-11", n, n);
  await refuse(s, "J-12", 1, 4);
  const ctx = { owner: OWNER, tested: new Set(["J-11", "J-12"]) };
  const someone = await sendBack(s, "J-11", { by: "someone-else", reason: "r", at: at(9) }, ctx);
  assert.equal(!someone.ok && someone.reason, SEND_BACK_REFUSALS.notOwner);
  const reasonless = await sendBack(s, "J-11", { by: OWNER, reason: " ", at: at(9) }, ctx);
  assert.equal(!reasonless.ok && reasonless.reason, SEND_BACK_REFUSALS.noReason);
  const once = await sendBack(s, "J-12", { by: OWNER, reason: "r", at: at(9) }, ctx);
  assert.equal(!once.ok && once.reason, SEND_BACK_REFUSALS.notWaiting, "one refusal is not an escalation");
  assert.deepEqual((await escalatedJobs(s)).map((e) => e.job), ["J-11"], "nothing was written");
});

test("only the gate's refusals of the agent's work are counted, and only for a job in the graph", async () => {
  assert.deepEqual([...COUNTED_REFUSALS].sort(), ["bad_patch", "check_failed"]);
  const s = await productStore([job("J-11")]);
  for (const reason of ["main_moved", "not_on_frontier", "merge_refused", "pending"]) {
    await assert.rejects(recordRefusedAttempt(s, { job: "J-11", reason, detail: "d", at: at(1) }), new RegExp(reason));
  }
  await assert.rejects(recordRefusedAttempt(s, { job: "J-99", reason: "check_failed", detail: "d", at: at(1) }), /J-99/);
  assert.equal((await s.listNodes({ kind: REFUSED_ATTEMPT })).length, 0, "nothing was written");
  const id = await recordRefusedAttempt(s, { job: "J-11", reason: "check_failed", detail: "d", at: at(1) });
  const n = await s.getNode(id);
  assert.equal(n?.kind, REFUSED_ATTEMPT);
  assert.equal(n?.graph, "exploration");
  assert.deepEqual(await refusedAttempts(s, "J-11"), [{ id, reason: "check_failed", detail: "d", at: at(1).toISOString() }]);
});

test("refusals are counted in time order, and a send-back resets only its own job", async () => {
  const s = await productStore([job("J-11"), job("J-12")]);
  await refuse(s, "J-11", 2, 20);
  await refuse(s, "J-11", 1, 10);
  for (const n of [1, 2, 3]) await refuse(s, "J-12", n, n);
  await refuse(s, "J-11", 3, 30);
  assert.deepEqual((await refusedAttempts(s, "J-11")).map((r) => r.at), [at(10), at(20), at(30)].map((d) => d.toISOString()));
  assert.deepEqual((await escalatedJobs(s)).map((e) => e.job), ["J-11", "J-12"]);
  const sent = await sendBack(s, "J-12", { by: OWNER, reason: "dismissed: the tests were wrong and are fixed", at: at(40) }, { owner: OWNER });
  assert.ok(sent.ok);
  assert.deepEqual((await escalatedJobs(s)).map((e) => e.job), ["J-11"]);
});

test("the status page shows an escalated job with its refusals and their reasons", async () => {
  const dir = join(mkdtempSync(join(tmpdir(), "j115-")), "state");
  const f = await FileGraphStore.open(dir);
  await f.addNode({ id: "J-11", graph: "prd", kind: "job", title: "Turn indicator" });
  await f.addNode({ id: "J-12", graph: "prd", kind: "job", title: "Words" });
  for (const n of [1, 2, 3]) await refuse(f, "J-11", n, n);
  await refuse(f, "J-12", 1, 4);
  const source = {
    async stateFile(name: string) { const p = join(dir, name); return existsSync(p) ? readFileSync(p, "utf8") : undefined; },
    async actionsRuns() { return []; },
  };
  const s = await statusFromRecords(source, { repository: "tjgionet/tictactoe", requiredChecks: CHECKS, now: NOW });
  assert.deepEqual(s.jobs.map((j) => [j.id, j.refusedAttempts.length]), [["J-11", 3], ["J-12", 1]]);
  assert.deepEqual(s.frontier, ["J-12"]);
  const html = renderStatus(s);
  const marked = [...html.matchAll(/data-job="([^"]+)"[^>]*data-escalated="true"/g)].map((m) => m[1]);
  assert.deepEqual(marked, ["J-11"]);
  for (const n of [1, 2, 3]) assert.ok(html.includes(`attempt ${n}: check test ended failure`), `refusal ${n} is shown`);
  assert.ok(html.includes("check_failed") && html.includes("bad_patch"));
});
