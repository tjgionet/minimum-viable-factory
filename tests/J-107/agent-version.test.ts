// J-107 (ADR-0029): an agent's version is the SHA-256 of its role, its pinned model, its instructions and its tool
// definitions, computed by code, and the records of its work carry it.
//   src/run/agent-version.ts
//     AGENT_ROLES = ["product-owner", "reviewer", "reviser", "test-writer", "implementer"]
//     agentVersion({ role, modelId, instructions, tool? }) -> 64 lowercase hex characters
//     roleVersion(role, modelId) -> agentVersion of that role's own instructions and tool (throws on an unknown role
//       or an empty model ID)
//   src/store/agent-work.ts
//     AGENT_WORK_RECORD = "agent-work"
//     recordAgentWork(store, { role, agentVersion, jobs, what, at }) -> the record's ID; throws on a bad record
//     agentWork(store) -> [{ role, agentVersion, jobs, what, at }] in the order written
// No network calls. Locked once merged: an implementation pull request may not change it (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { AGENT_ROLES, agentVersion, roleVersion } from "../../src/run/agent-version.ts";
import { AGENT_WORK_RECORD, agentWork, recordAgentWork } from "../../src/store/agent-work.ts";
import { FILES_TOOL, IMPLEMENTER_INSTRUCTIONS, TEST_WRITER_INSTRUCTIONS } from "../../src/build-job/build-job.ts";
import { REVIEWER_INSTRUCTIONS } from "../../src/reviewer/reviewer.ts";
import { REVISER_INSTRUCTIONS } from "../../src/product-owner/revise.ts";
import { PRODUCT_OWNER_INSTRUCTIONS } from "../../src/product-owner/product-owner.ts";
import { parseProductJobs, PRODUCT_CHECKS, productStore } from "../../src/build-job/product-jobs.ts";
import { provenJobIds } from "../../src/proof/proven.ts";
import { GRAPH, PRD_PATH } from "../J-103/tictactoe.ts";
import { PRD_NOW, RECORDS_NOW } from "../J-103/tictactoe-now.ts";

const M = "arn:aws:bedrock:us-east-1:111122223333:inference-profile/us.anthropic.claude-sonnet-4-6";
const HEX = /^[0-9a-f]{64}$/;
const BASE = { role: "implementer", modelId: M, instructions: "Write the code.", tool: { name: "write_files" } };

test("the same role, model, instructions and tool give the same version; any change to one gives another", () => {
  const v = agentVersion(BASE);
  assert.match(v, HEX);
  assert.equal(agentVersion({ ...BASE }), v);
  const others = [
    agentVersion({ ...BASE, instructions: "Write the code!" }),
    agentVersion({ ...BASE, role: "test-writer" }),
    agentVersion({ ...BASE, modelId: M.replace("sonnet-4-6", "sonnet-4-7") }),
    agentVersion({ ...BASE, tool: { name: "write_files", strict: true } }),
    agentVersion({ role: BASE.role, modelId: M, instructions: BASE.instructions }),
  ];
  for (const o of others) { assert.match(o, HEX); assert.notEqual(o, v); }
  assert.equal(new Set(others).size, others.length);
  // The parts cannot run into each other: moving text from one part to the next changes the version.
  assert.notEqual(agentVersion({ role: "reviewer", modelId: "ab", instructions: "c" }), agentVersion({ role: "reviewer", modelId: "a", instructions: "bc" }));
});

test("each role's version is computed from that role's own instructions and tool", () => {
  assert.deepEqual([...AGENT_ROLES], ["product-owner", "reviewer", "reviser", "test-writer", "implementer"]);
  const own: Record<string, { instructions: string; tool?: unknown }> = {
    "product-owner": { instructions: PRODUCT_OWNER_INSTRUCTIONS },
    reviewer: { instructions: REVIEWER_INSTRUCTIONS },
    reviser: { instructions: REVISER_INSTRUCTIONS },
    "test-writer": { instructions: TEST_WRITER_INSTRUCTIONS, tool: FILES_TOOL },
    implementer: { instructions: IMPLEMENTER_INSTRUCTIONS, tool: FILES_TOOL },
  };
  for (const role of AGENT_ROLES) assert.equal(roleVersion(role, M), agentVersion({ role, modelId: M, ...own[role]! }), role);
  assert.equal(new Set(AGENT_ROLES.map((r) => roleVersion(r, M))).size, AGENT_ROLES.length);
  assert.throws(() => roleVersion("designer" as any, M));
  assert.throws(() => roleVersion("implementer", ""));
  assert.throws(() => roleVersion("implementer", "  "));
});

async function store() {
  const jobs = parseProductJobs(GRAPH, (p) => (p === PRD_PATH ? PRD_NOW : undefined));
  return productStore(jobs, (f) => RECORDS_NOW[`state/${f}`]);
}

test("a record of an agent's work carries its version, and is read back in the order written", async () => {
  const s = await store();
  const at = new Date("2026-12-20T18:00:00Z");
  const v = roleVersion("implementer", M);
  const id = await recordAgentWork(s, { role: "implementer", agentVersion: v, jobs: ["J-4"], what: "code pull request tjgionet/tictactoe#26", at });
  await recordAgentWork(s, { role: "reviewer", agentVersion: roleVersion("reviewer", M), jobs: ["J-5", "J-6"], what: "review of outcomes/tic-tac-toe.md", at });
  const node = await s.getNode(id);
  assert.equal(node?.kind, AGENT_WORK_RECORD);
  assert.equal(AGENT_WORK_RECORD, "agent-work");
  assert.equal(node?.graph, "exploration");
  assert.deepEqual(await agentWork(s), [
    { role: "implementer", agentVersion: v, jobs: ["J-4"], what: "code pull request tjgionet/tictactoe#26", at: at.toISOString() },
    { role: "reviewer", agentVersion: roleVersion("reviewer", M), jobs: ["J-5", "J-6"], what: "review of outcomes/tic-tac-toe.md", at: at.toISOString() },
  ]);
});

test("a bad record of agent work is refused and nothing is written", async () => {
  const s = await store();
  const at = new Date("2026-12-20T18:00:00Z");
  const good = { role: "implementer" as const, agentVersion: roleVersion("implementer", M), jobs: ["J-4"], what: "code pull request", at };
  const before = (await s.listNodes({ graph: "exploration" })).length;
  for (const [name, bad] of [
    ["unknown role", { ...good, role: "designer" }],
    ["version not hex", { ...good, agentVersion: "v1" }],
    ["version upper case", { ...good, agentVersion: good.agentVersion.toUpperCase() }],
    ["no jobs", { ...good, jobs: [] }],
    ["not a job ID", { ...good, jobs: ["J-4; rm"] }],
    ["empty what", { ...good, what: " " }],
    ["control characters", { ...good, what: "a\nb" }],
    ["too long", { ...good, what: "x".repeat(501) }],
  ] as const) {
    await assert.rejects(recordAgentWork(s, bad as any), Error, name);
  }
  assert.equal((await s.listNodes({ graph: "exploration" })).length, before);
});

test("records of agent work change neither proof nor the open challenges", async () => {
  const s = await store();
  const t = new Date("2026-12-20T18:00:00Z");
  const proven = await provenJobIds(s, PRODUCT_CHECKS, t);
  for (const job of ["J-1", "J-2", "J-3"]) {
    await recordAgentWork(s, { role: "implementer", agentVersion: roleVersion("implementer", M), jobs: [job], what: "code", at: t });
  }
  assert.deepEqual(await provenJobIds(s, PRODUCT_CHECKS, t), proven);
  assert.deepEqual(await s.listEdges({ kind: "challenges" }).then((e) => e.length), await store().then((x) => x.listEdges({ kind: "challenges" })).then((e) => e.length));
});
