// J-120 (PRD-001, ADR-0037): the implementer's brief lists every failure that still applies, not only the latest.
// Contract: src/build-job/build-job.ts proposeStage, implementation stage. Besides the latest fact (ADR-0035, -0036),
//   the prompt lists, under "Tests that failed in earlier attempts too", the failing tests (file, project, title, most
//   recent message) and failing unit test files of up to four earlier refused attempts at the job whose testsSha256
//   equals testsHash of the job's current tests; each once, and none the latest attempt already lists. Earlier diffs
//   are not shown. A fact with no testsSha256 is never combined.
// No network: GitHub and the model are faked. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { proposeStage } from "../../src/build-job/build-job.ts";
import { attemptRecords } from "../../src/gate/attempt-records.ts";
import { attemptFact } from "../../src/gate/attempt-fact.ts";
import { challengeRecords } from "../../src/gate/challenge-records.ts";
import { appOptions, FACTORY, github, PRODUCT, reader } from "../J-106/records-fake.ts";
import { CODE_FILES, OWN_TEST, OWN_TEST_TEXT, scripted, snapshot, stage, write } from "../J-113/fixture.ts";

const EARLIER = "Tests that failed in earlier attempts too";
const OWN = [{ path: OWN_TEST, content: OWN_TEST_TEXT }];
const OTHER = [{ path: OWN_TEST, content: "// an older version of the test\n" }];
const spec = (title: string, message: string) => ({ title, file: "J-1/a.spec.ts", tests: [{ projectName: "phone", status: "unexpected", results: [{ status: "failed", error: { message } }] }] });
const fact = (n: number, specs: unknown[], o: { tests?: typeof OWN; unit?: string } = {}) => attemptFact({
  base: "a".repeat(40), files: [{ path: "src/main.ts", after: `// DIFF-${n}\n` }],
  test: { ok: true, files: { "playwright.json": JSON.stringify({ suites: [{ title: "J-1/a.spec.ts", file: "J-1/a.spec.ts", specs }] }), ...(o.unit ? { "unit.txt": `fail ${o.unit}\n` } : {}) } },
  ...(o.tests ? { tests: o.tests } : {}),
});
async function promptAfter(...facts: unknown[]) {
  const g = github();
  for (const f of facts) assert.ok((await attemptRecords(appOptions(g)).refused({ repository: PRODUCT, job: "J-1", reason: "check_failed", detail: "x", fact: f } as any)).ok);
  // Three refusals escalate the job (J-115): the owner's send-back puts it back, and keeps its facts (ADR-0036).
  if (facts.length >= 3) assert.ok((await challengeRecords(appOptions(g)).sendBack({ repository: PRODUCT, job: "J-1", by: FACTORY.split("/")[0]!, reason: "again" })).ok);
  const m = scripted([write(CODE_FILES)]);
  const r = await proposeStage(stage({ stage: "implementation", snap: { ...snapshot(), records: reader(g.recordsFiles()) }, model: m.fn }));
  assert.ok(r.ok, JSON.stringify(r).slice(0, 300));
  return m.requests[0]!.prompt;
}
const count = (s: string, sub: string) => s.split(sub).length - 1;

test("an earlier attempt's failures are listed beside the latest's, with only the latest diff", async () => {
  const p = await promptAfter(
    fact(1, [spec("RESULT-TEXT-24PX", "Expected >= 24, received 18")], { tests: OWN, unit: "tests/J-1/UNIT-EARLY.test.ts" }),
    fact(2, [spec("TAP-TARGET-80PX", "Expected >= 80, received 56")], { tests: OWN }),
  );
  assert.ok(p.includes("TAP-TARGET-80PX") && p.includes("received 56"), "the latest failure");
  assert.ok(p.includes(EARLIER));
  assert.ok(p.includes("RESULT-TEXT-24PX") && p.includes("received 18"), "the earlier failure");
  assert.ok(p.includes("tests/J-1/UNIT-EARLY.test.ts"), "the earlier failing unit file");
  assert.ok(p.indexOf("RESULT-TEXT-24PX") > p.indexOf(EARLIER));
  assert.ok(p.includes("DIFF-2") && !p.includes("DIFF-1"), "only the latest diff");
});

test("a test failing in several attempts is listed once, with its most recent message; none the latest lists", async () => {
  const p = await promptAfter(
    fact(1, [spec("SHARED", "old message"), spec("ONLY-EARLY", "early message A")], { tests: OWN }),
    fact(2, [spec("ONLY-EARLY", "early message B")], { tests: OWN }),
    fact(3, [spec("SHARED", "latest message")], { tests: OWN }),
  );
  assert.equal(count(p, "ONLY-EARLY"), 1);
  assert.ok(p.includes("early message B") && !p.includes("early message A"));
  assert.equal(count(p, "] SHARED"), 1, "SHARED is the latest's, so not listed again");
  assert.ok(!p.includes("old message"));
});

test("an earlier attempt against other tests, or with no tests hash, is not combined", async () => {
  const p = await promptAfter(
    fact(1, [spec("OTHER-TESTS", "m1")], { tests: OTHER }),
    fact(2, [spec("NO-HASH", "m2")]),
    fact(3, [spec("LATEST", "m3")], { tests: OWN }),
  );
  assert.ok(p.includes("LATEST"));
  assert.ok(!p.includes("OTHER-TESTS") && !p.includes("NO-HASH"));
  assert.ok(!p.includes(EARLIER), "nothing to combine");
});

test("at most four earlier attempts are combined", async () => {
  const facts = [1, 2, 3, 4, 5, 6].map((n) => fact(n, [spec(`FAIL-${n}`, `m${n}`)], { tests: OWN }));
  const p = await promptAfter(...facts);
  for (const n of [2, 3, 4, 5, 6]) assert.ok(p.includes(`FAIL-${n}`), `FAIL-${n}`);
  assert.ok(!p.includes("FAIL-1"), "the fifth earlier attempt is left out");
});
