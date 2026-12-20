// J-107 (ADR-0029): the gate writes the record of an agent's work into the product's records, with the version it
// computes itself from the role and the pinned model (src/run/agent-version.ts roleVersion); it never takes a version
// from the agent. The gate's CLIs call it after each pull request they merge, and for each review they record.
//   src/gate/agent-work-records.ts
//     agentWorkRecords(gateAppOptions) -> { record({ repository, role, modelId, jobs, what })
//       -> { ok: true, agentVersion, commit? } | { ok: false, reason, detail } }
//     AGENT_WORK_REFUSALS { badRequest: "bad_request" }; reasons may also be RECORDS_REFUSALS'
// No network calls: GitHub is faked (tests/J-106/records-fake.ts). Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { AGENT_WORK_REFUSALS, agentWorkRecords } from "../../src/gate/agent-work-records.ts";
import { RECORDS_REFUSALS } from "../../src/gate/product-records.ts";
import { roleVersion } from "../../src/run/agent-version.ts";
import { agentWork } from "../../src/store/agent-work.ts";
import { parseProductJobs, productStore } from "../../src/build-job/product-jobs.ts";
import { appOptions, BRANCH, FACTORY, github, GRAPH, PRD, PRD_PATH, PRODUCT, reader, writes } from "../J-106/records-fake.ts";

const M = "arn:aws:bedrock:us-east-1:111122223333:inference-profile/us.anthropic.claude-sonnet-4-6";
const JOBS = parseProductJobs(GRAPH, (p) => (p === PRD_PATH ? PRD : undefined));
const REQ = { repository: PRODUCT, role: "implementer" as const, modelId: M, jobs: ["J-1"], what: `code pull request ${PRODUCT}#6` };

test("the gate records an agent's work with the version it computes, in the product's records", async () => {
  const g = github();
  const r = await agentWorkRecords(appOptions(g)).record(REQ);
  assert.ok(r.ok, JSON.stringify(r));
  assert.equal(r.agentVersion, roleVersion("implementer", M));
  assert.ok(r.commit);
  assert.ok(g.world.refs[BRANCH], "written to the records branch");
  const store = await productStore(JOBS, reader(g.recordsFiles()));
  const work = await agentWork(store);
  assert.equal(work.length, 1);
  assert.deepEqual({ ...work[0], at: undefined }, { role: "implementer", agentVersion: roleVersion("implementer", M), jobs: ["J-1"], what: REQ.what, at: undefined });
  assert.match(work[0]!.at, /^\d{4}-\d\d-\d\dT/);

  const again = await agentWorkRecords(appOptions(g)).record({ ...REQ, role: "test-writer", what: `tests pull request ${PRODUCT}#5` });
  assert.ok(again.ok);
  assert.equal(again.agentVersion, roleVersion("test-writer", M));
  assert.equal((await agentWork(await productStore(JOBS, reader(g.recordsFiles())))).length, 2);
});

test("a bad request, or this factory's own repository, is refused and nothing is written", async () => {
  for (const [name, req, reason] of [
    ["unknown role", { ...REQ, role: "designer" }, AGENT_WORK_REFUSALS.badRequest],
    ["no model", { ...REQ, modelId: "" }, AGENT_WORK_REFUSALS.badRequest],
    ["a job the graph does not have", { ...REQ, jobs: ["J-99"] }, AGENT_WORK_REFUSALS.badRequest],
    ["not a job ID", { ...REQ, jobs: ["J-1; rm"] }, AGENT_WORK_REFUSALS.badRequest],
    ["no jobs", { ...REQ, jobs: [] }, AGENT_WORK_REFUSALS.badRequest],
    ["this factory", { ...REQ, repository: FACTORY }, RECORDS_REFUSALS.factoryRepository],
  ] as const) {
    const g = github();
    const r = await agentWorkRecords(appOptions(g)).record(req as any);
    assert.equal(!r.ok && r.reason, reason, `${name}: ${JSON.stringify(r)}`);
    assert.deepEqual(writes(g), [], name);
  }
  assert.equal(AGENT_WORK_REFUSALS.badRequest, "bad_request");
});
