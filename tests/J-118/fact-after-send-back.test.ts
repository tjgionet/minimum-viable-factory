// J-118 (PRD-001, ADR-0036): a send-back keeps the job's last fact, unless the job's tests changed.
// Contract:
//   src/gate/attempt-fact.ts testsHash(files: { path, content }[]) -> the SHA-256, in hex, of
//     JSON.stringify of [path, content] pairs in path order. attemptFact({ ..., tests? }) records testsHash(tests)
//     as `testsSha256` when tests are given; checkFact accepts a 64-character hex testsSha256.
//   src/gate/attempt-records.ts attemptFactFromGitHub reads the job's own test files (tests/<job>/) at the patch's
//     base and passes them as tests.
//   src/build-job/build-job.ts: the implementer's brief shows the job's latest refused attempt that has a fact, even
//     after the owner's send-back, unless its testsSha256 differs from testsHash of the snapshot's tests/<job>/
//     files. A fact with no testsSha256 is shown as if the tests had not changed.
// No network: GitHub and the model are faked. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { proposeStage } from "../../src/build-job/build-job.ts";
import { attemptRecords, attemptFactFromGitHub } from "../../src/gate/attempt-records.ts";
import { challengeRecords } from "../../src/gate/challenge-records.ts";
import { attemptFact, checkFact, testsHash } from "../../src/gate/attempt-fact.ts";
import { appOptions, BASE, FACTORY, github, GRAPH, HEAD, J1_PULL, J1_TESTS, PRD, PRD_PATH, PRODUCT, reader, TEST_CHECK, TYPECHECK_CHECK } from "../J-106/records-fake.ts";
import { CODE_FILES, OWN_TEST, OWN_TEST_TEXT, scripted, snapshot, stage, write } from "../J-113/fixture.ts";

const HEADING = "Your previous attempt at this job was refused";
const OWN = [{ path: OWN_TEST, content: OWN_TEST_TEXT }];
const fact = (n: number, tests?: { path: string; content: string }[]) => attemptFact({
  base: "a".repeat(40), files: [{ path: "src/main.ts", after: `// ATTEMPT-${n}\n` }],
  test: { ok: true, files: { "unit.txt": `fail tests/J-1/UNIT-${n}.test.ts\n` } },
  ...(tests ? { tests } : {}),
});
const refusal = (f: unknown) => ({ repository: PRODUCT, job: "J-1", reason: "check_failed", detail: "check test ended failure", fact: f }) as any;
const OWNER = FACTORY.split("/")[0]!;

async function escalatedAndSentBack(last: unknown) {
  const g = github();
  for (const f of [...[1, 2, 1, 2, 2].map((n) => fact(n, OWN)), last]) assert.ok((await attemptRecords(appOptions(g)).refused(refusal(f))).ok);
  assert.ok((await challengeRecords(appOptions(g)).sendBack({ repository: PRODUCT, job: "J-1", by: OWNER, reason: "try again with the fact" })).ok);
  return g;
}
async function implementerPrompt(g: ReturnType<typeof github>, ownTest = OWN_TEST_TEXT) {
  const m = scripted([write(CODE_FILES)]);
  const snap = { ...snapshot({ [OWN_TEST]: ownTest }), records: reader(g.recordsFiles()) };
  const r = await proposeStage(stage({ stage: "implementation", snap, model: m.fn }));
  assert.ok(r.ok, JSON.stringify(r).slice(0, 300));
  return m.requests[0]!.prompt;
}

test("testsHash is the SHA-256 of the [path, content] pairs in path order", () => {
  const files = [{ path: "tests/J-1/b.spec.ts", content: "B" }, { path: "tests/J-1/a.test.ts", content: "A" }];
  const want = createHash("sha256").update(JSON.stringify([["tests/J-1/a.test.ts", "A"], ["tests/J-1/b.spec.ts", "B"]])).digest("hex");
  assert.equal(testsHash(files), want);
  assert.equal(fact(1, files).testsSha256, want);
  assert.equal(fact(1).testsSha256, undefined);
  assert.equal(checkFact(fact(1, files)).testsSha256, want);
  for (const bad of ["abc", "g".repeat(64), 7]) assert.throws(() => checkFact({ ...fact(1), testsSha256: bad }), String(bad));
});

test("after six refusals and a send-back, the next brief shows the latest fact when the tests are the same", async () => {
  const g = await escalatedAndSentBack(fact(3, OWN));
  const prompt = await implementerPrompt(g);
  assert.ok(prompt.includes(HEADING));
  assert.ok(prompt.includes("ATTEMPT-3") && prompt.includes("UNIT-3"));
  assert.ok(!prompt.includes("ATTEMPT-2") && !prompt.includes("ATTEMPT-1"), "only the latest");
});

test("after a send-back, a fact whose job's tests changed since is not shown", async () => {
  const g = await escalatedAndSentBack(fact(3, OWN));
  const prompt = await implementerPrompt(g, "// the owner fixed this test\n");
  assert.ok(!prompt.includes(HEADING));
  assert.ok(!prompt.includes("ATTEMPT-3"));
});

test("a fact with no tests hash is shown after a send-back, as if the tests had not changed", async () => {
  const g = await escalatedAndSentBack(fact(3));
  const prompt = await implementerPrompt(g);
  assert.ok(prompt.includes(HEADING) && prompt.includes("ATTEMPT-3"));
});

test("the gate hashes the job's own tests at the patch's base", async () => {
  const g = github({
    pulls: { "6": { ...J1_PULL(), merged: false, state: "open", merge_commit_sha: null } as any },
    checks: { [HEAD]: [TEST_CHECK({ conclusion: "failure" }), TYPECHECK_CHECK()] },
    main: { "graph.md": GRAPH, [PRD_PATH]: PRD, ...J1_TESTS, "tests/J-2/other.test.ts": "// not J-1's\n" },
  });
  const f = await attemptFactFromGitHub(appOptions(g), {
    repository: PRODUCT, pr: `https://github.com/${PRODUCT}/pull/6`,
    patch: { repository: PRODUCT, job: "J-1", stage: "implementation", baseSha: BASE, title: "J-1 code", files: [{ path: "src/main.ts", content: "x\n" }] },
    readReports: async () => ({ ok: true, files: { "unit.txt": "fail tests/J-1/scaffold.test.ts\n" } }),
  });
  assert.equal(f.testsSha256, testsHash(Object.entries(J1_TESTS).map(([path, content]) => ({ path, content }))));
});
