// J-216 (ADR-0050): the owner tells a job's next attempt what to do before its attempts are used. The failure that led to it:
// three attempts at Pong's J-8 in a row made one mistake that the owner's reason did not speak of (run 52302283160), and a
// job with attempts left cannot be sent back.
//   src/reviewer/rounds.ts      advise(store, job, { by, reason, at }, { owner }): records the advice. Only the owner, with a
//     reason, for a job that was refused and has attempts left ("not_waiting" otherwise: it has nothing to advise on, or
//     waits for a send-back). It gives no more attempts.
//   src/store/attempts.ts       attemptsReason: the latest of the owner's advice and send-back
//   src/gate/challenge-records.ts  advise({ repository, job, by, reason }), and .github/workflows/advise.yml, the owner's only
// No network. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseProductJobs, productStore } from "../../src/build-job/product-jobs.ts";
import { challengeRecords, CHALLENGE_RECORD_REFUSALS } from "../../src/gate/challenge-records.ts";
import { attemptRecords } from "../../src/gate/attempt-records.ts";
import { checkWorkflowText } from "../../src/consistency/workflows.ts";
import { advise, SEND_BACK_REFUSALS, sendBack } from "../../src/reviewer/rounds.ts";
import { attemptsReason, isEscalated, recordRefusedAttempt, refusedAttempts } from "../../src/store/attempts.ts";
import { appOptions, FACTORY, github, GRAPH, PRD, PRD_PATH, PRODUCT, reader, T0, writes } from "../J-106/records-fake.ts";

const OWNER = "tjgionet";
const at = (minute: number) => new Date(Date.UTC(2026, 11, 28, 10, minute));
const empty = () => productStore(parseProductJobs(GRAPH, (p) => (p === PRD_PATH ? PRD : undefined)));
const refuse = (s: Awaited<ReturnType<typeof empty>>, minute: number) => recordRefusedAttempt(s, { job: "J-1", reason: "check_failed", detail: "a test failed", at: at(minute) });

test("advice reaches the next attempts in place of the last reason, and gives no more of them", async () => {
  const s = await empty();
  for (const m of [1, 2, 3, 4, 5, 6]) await refuse(s, m);
  assert.ok((await sendBack(s, "J-1", { by: OWNER, reason: "Scale the speed", at: at(7) }, { owner: OWNER, tested: new Set(["J-1"]) })).ok);
  for (const m of [8, 9, 10]) await refuse(s, m);
  const told = await advise(s, "J-1", { by: OWNER, reason: "Count the skipped time too", at: at(11) }, { owner: OWNER });
  assert.ok(told.ok, JSON.stringify(told));
  assert.equal(await attemptsReason(s, "J-1"), "Count the skipped time too");
  assert.equal((await refusedAttempts(s, "J-1")).length, 3, "the attempts used stay used");
  for (const m of [12, 13, 14]) await refuse(s, m);
  assert.equal(await isEscalated(s, "J-1"), true);
  assert.ok((await sendBack(s, "J-1", { by: OWNER, reason: "Start over", at: at(15) }, { owner: OWNER, tested: new Set(["J-1"]) })).ok);
  assert.equal(await attemptsReason(s, "J-1"), "Start over", "a later send-back takes its place");
});

test("only the owner advises, with a reason, on a job that was refused and has attempts left", async () => {
  const s = await empty();
  const ask = async (o: { job?: string; by?: string; reason?: string } = {}) => {
    const r = await advise(s, o.job ?? "J-1", { by: o.by ?? OWNER, reason: o.reason ?? "r", at: at(30) }, { owner: OWNER });
    return r.ok ? "ok" : r.reason;
  };
  assert.equal(await ask(), SEND_BACK_REFUSALS.notWaiting, "nothing was refused yet");
  await refuse(s, 1);
  const before = (await s.listNodes({})).length;
  assert.equal(await ask({ by: "someone" }), SEND_BACK_REFUSALS.notOwner);
  assert.equal(await ask({ reason: " " }), SEND_BACK_REFUSALS.noReason);
  assert.equal(await ask({ job: "J-99" }), SEND_BACK_REFUSALS.unknownJob);
  for (const m of [2, 3, 4, 5, 6]) await refuse(s, m);
  assert.equal(await ask(), SEND_BACK_REFUSALS.notWaiting, "its attempts are used: it waits for a send-back");
  assert.equal((await s.listNodes({})).length, before + 5, "a refusal writes nothing");
});

test("the gate records it in the product's records, and the owner's workflow offers it", async () => {
  const g = github();
  assert.ok((await attemptRecords(appOptions(g)).refused({ repository: PRODUCT, job: "J-1", reason: "check_failed", detail: "x" })).ok);
  const n = writes(g).length;
  const gate = challengeRecords(appOptions(g, FACTORY, new Date(T0.getTime() + 60_000)));
  for (const [d, why] of [[{ job: "J-1; rm", by: OWNER, reason: "r" }, CHALLENGE_RECORD_REFUSALS.badRequest], [{ job: "J-1", by: OWNER, reason: "r\u0000" }, CHALLENGE_RECORD_REFUSALS.badRequest], [{ job: "J-1", by: "someone", reason: "r" }, SEND_BACK_REFUSALS.notOwner]] as const) {
    const r = await gate.advise({ repository: PRODUCT, ...d });
    assert.equal(!r.ok && r.reason, why);
  }
  assert.equal(writes(g).length, n, "a refusal writes nothing");
  assert.ok((await gate.advise({ repository: PRODUCT, job: "J-1", by: OWNER, reason: "Count the skipped time too" })).ok);
  const s = await productStore(parseProductJobs(GRAPH, (p) => (p === PRD_PATH ? PRD : undefined)), reader(g.recordsFiles()) as any);
  assert.equal(await attemptsReason(s, "J-1"), "Count the skipped time too");
  const workflow = readFileSync(new URL("../../.github/workflows/advise.yml", import.meta.url), "utf8");
  assert.deepEqual(checkWorkflowText("advise.yml", workflow), []);
  assert.match(workflow, /if: github\.repository == 'tjgionet\/minimum-viable-factory' && github\.actor == github\.repository_owner\n/);
  assert.doesNotMatch(workflow, /schedule:|workflow_call:/, "only the owner starts it");
  assert.match(workflow, /\n {6}ACTION: advise\n/);
});
