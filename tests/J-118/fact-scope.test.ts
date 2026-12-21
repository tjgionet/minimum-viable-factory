// J-118 (PRD-001, ADR-0036): the fact shown is the job's own, and only the job's own tests decide whether it applies.
// Contract: as in fact-after-send-back.test.ts. A refused attempt at another job never shows in this job's brief, and
//   a change to another job's tests does not hide this job's fact.
// No network: GitHub and the model are faked. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { proposeStage } from "../../src/build-job/build-job.ts";
import { attemptRecords } from "../../src/gate/attempt-records.ts";
import { attemptFact } from "../../src/gate/attempt-fact.ts";
import { appOptions, github, PRODUCT, reader } from "../J-106/records-fake.ts";
import { CODE_FILES, OWN_TEST, OWN_TEST_TEXT, scripted, snapshot, stage, write } from "../J-113/fixture.ts";

const HEADING = "Your previous attempt at this job was refused";
const fact = (tag: string, tests?: { path: string; content: string }[]) => attemptFact({
  base: "a".repeat(40), files: [{ path: "src/main.ts", after: `// ${tag}\n` }], ...(tests ? { tests } : {}),
});
async function prompt(g: ReturnType<typeof github>, extra: Record<string, string> = {}) {
  const m = scripted([write(CODE_FILES)]);
  const r = await proposeStage(stage({ stage: "implementation", snap: { ...snapshot(extra), records: reader(g.recordsFiles()) }, model: m.fn }));
  assert.ok(r.ok, JSON.stringify(r).slice(0, 300));
  return m.requests[0]!.prompt;
}

test("another job's refused attempt is never shown in this job's brief", async () => {
  const g = github();
  assert.ok((await attemptRecords(appOptions(g)).refused({ repository: PRODUCT, job: "J-2", reason: "check_failed", detail: "x", fact: fact("OTHER-JOB") } as any)).ok);
  const p = await prompt(g);
  assert.ok(!p.includes(HEADING));
  assert.ok(!p.includes("OTHER-JOB"));
});

test("a change to another job's tests does not hide this job's fact", async () => {
  const g = github();
  assert.ok((await attemptRecords(appOptions(g)).refused({ repository: PRODUCT, job: "J-1", reason: "check_failed", detail: "x", fact: fact("OWN-JOB", [{ path: OWN_TEST, content: OWN_TEST_TEXT }]) } as any)).ok);
  const p = await prompt(g, { "tests/J-2/new.spec.ts": "// a later job's new test\n" });
  assert.ok(p.includes(HEADING) && p.includes("OWN-JOB"));
});
