// J-115 (ADR-0033; kit E9 interim): the gate records each implementation it refuses for the agent's own work in the
// product's records, through src/gate/product-records.ts like every records write. After six (J-184), the coordinator's
// frontier no longer picks the job; the owner's send-back through the Product records workflow (send-back) puts it
// back. When the gate refuses an implementation, job-apply-cli records it.
//   src/gate/attempt-records.ts attemptRecords(gateAppOptions).refused({ repository, job, reason, detail, pr? })
//     -> { ok: true, commit? } | { ok: false, reason, detail }. A reason not in COUNTED_REFUSALS, a job not in the
//     product's graph, or a detail that is not one line of at most 1000 characters is refused bad_request, writing
//     nothing.
//   src/gate/job-apply-cli.ts calls attemptRecords(app).refused( for a refused implementation whose reason is counted.
//   src/gate/product-apply.ts applyAndMerge keeps the reason of a patch the writer refuses before its pull request
//     opens (a bad patch), so it can be counted.
// No network calls: GitHub is faked (tests/J-106/records-fake.ts). Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { attemptRecords } from "../../src/gate/attempt-records.ts";
import { applyAndMerge } from "../../src/gate/product-apply.ts";
import { challengeRecords } from "../../src/gate/challenge-records.ts";
import { REFUSED_ATTEMPT } from "../../src/store/attempts.ts";
import { nextProductJob, parseProductJobs } from "../../src/build-job/product-jobs.ts";
import { appOptions, FACTORY, github, GRAPH, PRD, PRD_PATH, PRODUCT, reader, T0, writes } from "../J-106/records-fake.ts";

const JOBS = parseProductJobs(GRAPH, (p) => (p === PRD_PATH ? PRD : undefined));
const OWNER = FACTORY.split("/")[0]!;
const next = async (g: ReturnType<typeof github>) => (await nextProductJob(JOBS, T0, reader(g.recordsFiles())))?.job.id;
const refusal = (n: number) => ({ repository: PRODUCT, job: "J-1", reason: "check_failed", detail: `check test ended failure (${n})`, pr: `https://github.com/${PRODUCT}/pull/${40 + n}` });

test("six refusals recorded by the gate take the job off the frontier; the owner's send-back puts it back", async () => {
  const g = github();
  assert.equal(await next(g), "J-1");
  for (const n of [1, 2, 3, 4, 5, 6]) {
    const r = await attemptRecords(appOptions(g)).refused(refusal(n));
    assert.ok(r.ok, JSON.stringify(r));
  }
  const nodes = g.recordsFiles()!["state/nodes.jsonl"]!.split("\n").filter((l) => l.includes(REFUSED_ATTEMPT));
  assert.equal(nodes.length, 6);
  assert.equal(await next(g), undefined, "J-1 is escalated, and J-2 and J-3 require it");

  const sent = await challengeRecords(appOptions(g)).sendBack({ repository: PRODUCT, job: "J-1", by: OWNER, reason: "fixed the J-1 test in #62" });
  assert.ok(sent.ok, JSON.stringify(sent));
  assert.equal(await next(g), "J-1");
});

test("a refusal that is not the agent's work, or a bad request, is refused and writes nothing", async () => {
  const g = github();
  for (const bad of [
    { ...refusal(1), reason: "main_moved" },
    { ...refusal(1), job: "J-99" },
    { ...refusal(1), job: "../J-1" },
    { ...refusal(1), detail: "two\nlines" },
    { ...refusal(1), detail: "x".repeat(1001) },
  ]) {
    const r = await attemptRecords(appOptions(g)).refused(bad);
    assert.equal(!r.ok && r.reason, "bad_request", JSON.stringify(bad).slice(0, 80));
  }
  assert.deepEqual(writes(g), []);
});

test("job-apply-cli records a refused implementation", () => {
  const cli = readFileSync(new URL("../../src/gate/job-apply-cli.ts", import.meta.url), "utf8");
  assert.match(cli, /attemptRecords\(app\)\.refused\(/);
  assert.match(cli, /COUNTED_REFUSALS/);
});

test("a patch refused before its pull request opens keeps its reason", async () => {
  const refusal = Object.assign(new Error("bad_patch: tests/J-1/a.test.ts is a locked test"), { reason: "bad_patch" });
  const writer = { apply: async () => { throw refusal; }, merge: async () => assert.fail("never merged") };
  const r = await applyAndMerge({ writer, patch: {}, sleep: async () => {}, attempts: 1, pollMs: 0 });
  assert.deepEqual(r, { status: "refused", reason: "bad_patch", detail: "bad_patch: tests/J-1/a.test.ts is a locked test" });
  const plain = await applyAndMerge({ writer: { ...writer, apply: async () => { throw new Error("network"); } }, patch: {}, sleep: async () => {}, attempts: 1, pollMs: 0 });
  assert.deepEqual(plain, { status: "refused", detail: "network" });
});
