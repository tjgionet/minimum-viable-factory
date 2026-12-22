// J-109 (ADR-0026): the gate records the design reviewer's reviews in the product's records, and the owner's
// dismissals of design findings, under the same guarantees as its other records writes (src/gate/product-records.ts).
//   src/gate/design-records.ts
//     DESIGN_RECORD_REFUSALS { badRequest: "bad_request", notATarget: "not_a_target" }; reasons may also be
//       RECORDS_REFUSALS' and src/store/design-findings.ts DESIGN_FINDING_REFUSALS'
//     designRecords(gateAppOptions) -> {
//       record(patch) -> { ok: true, findings: string[], commit? } | refusal
//       dismiss({ repository, finding, by, reason }) -> { ok: true, commit? } | refusal }
//   - The gate checks each review again against the records: its job must be a design review target now, with that
//     same run (proven, latest run, not yet read). Anything else, or a bad finding, refuses the whole patch and
//     writes nothing; recording the same patch twice refuses the second.
//   - Only the owner (this factory repository's owner) dismisses, with a reason.
// No network calls: GitHub is faked (tests/J-106/records-fake.ts). Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { DESIGN_RECORD_REFUSALS, designRecords } from "../../src/gate/design-records.ts";
import { RECORDS_REFUSALS } from "../../src/gate/product-records.ts";
import { DESIGN_FINDING_REFUSALS, openDesignFindings } from "../../src/store/design-findings.ts";
import { parseProductJobs, productStore } from "../../src/build-job/product-jobs.ts";
import { appOptions, BRANCH, FACTORY, github, GRAPH, line, PRD, PRD_PATH, PRODUCT, reader, writes } from "../J-106/records-fake.ts";

const JOBS = parseProductJobs(GRAPH, (p) => (p === PRD_PATH ? PRD : undefined));
const RUN = "https://github.com/tjgionet/tictactoe/actions/runs/50580117737/job/156071185661";
const OWNER = FACTORY.split("/")[0]!;
const J1_PROVEN = {
  "state/nodes.jsonl": line({ op: "node", node: { id: "tests/J-1/a.spec.ts", graph: "exploration", kind: "test", title: "a", status: "open" } }),
  "state/edges.jsonl": line({ op: "edge", edge: { src: "tests/J-1/a.spec.ts", dst: "J-1", kind: "proves" } }),
  "state/evidence.jsonl": ["integration", "type_check"].map((checkType) =>
    line({ op: "evidence", evidence: { testNode: "tests/J-1/a.spec.ts", checkType, runAt: "2026-12-19T16:07:32.000Z", passed: true, commit: "c".repeat(40), runLink: RUN } })).join(""),
};
const PATCH = { repository: PRODUCT, outcome: "outcomes/tic-tac-toe.md", reviews: [{ job: "J-1", runLink: RUN, findings: [{ what: "The board has no border", why: "A child cannot see where to tap" }] }] };
const proven = () => { const g = github(); g.commitRecords(J1_PROVEN); return g; };
const storeOf = async (g: ReturnType<typeof github>) => productStore(JOBS, reader(g.recordsFiles()));

test("the gate records a review's findings, checked again; the same review twice is refused", async () => {
  const g = proven();
  const r = await designRecords(appOptions(g)).record(PATCH);
  assert.ok(r.ok, JSON.stringify(r));
  assert.equal(r.findings.length, 1);
  assert.ok(r.commit);
  assert.deepEqual((await openDesignFindings(await storeOf(g))).map((f) => [f.id, f.job, f.what]), [[r.findings[0], "J-1", "The board has no border"]]);
  const before = writes(g).length;
  const again = await designRecords(appOptions(g)).record(PATCH);
  assert.equal(!again.ok && again.reason, DESIGN_RECORD_REFUSALS.notATarget);
  assert.equal(writes(g).length, before);
});

test("a review the records do not support, or a bad finding, refuses the whole patch and writes nothing", async () => {
  const other = "https://github.com/tjgionet/tictactoe/actions/runs/1/job/2";
  for (const [name, patch, reason] of [
    ["an unproven job", { ...PATCH, reviews: [...PATCH.reviews, { job: "J-2", runLink: RUN, findings: [] }] }, DESIGN_RECORD_REFUSALS.notATarget],
    ["not its latest run", { ...PATCH, reviews: [{ ...PATCH.reviews[0]!, runLink: other }] }, DESIGN_RECORD_REFUSALS.notATarget],
    ["a job the graph does not have", { ...PATCH, reviews: [{ ...PATCH.reviews[0]!, job: "J-9" }] }, DESIGN_RECORD_REFUSALS.notATarget],
    ["the same job twice", { ...PATCH, reviews: [PATCH.reviews[0]!, PATCH.reviews[0]!] }, DESIGN_RECORD_REFUSALS.badRequest],
    ["a two-line finding", { ...PATCH, reviews: [{ ...PATCH.reviews[0]!, findings: [{ what: "a\nb", why: "y" }] }] }, DESIGN_RECORD_REFUSALS.badRequest],
    ["this factory", { ...PATCH, repository: FACTORY }, RECORDS_REFUSALS.factoryRepository],
  ] as const) {
    const g = proven();
    const before = writes(g).length;
    const head = g.world.refs[BRANCH];
    const r = await designRecords(appOptions(g)).record(patch as any);
    assert.equal(!r.ok && r.reason, reason, `${name}: ${JSON.stringify(r)}`);
    assert.equal(writes(g).length, before, name);
    assert.equal(g.world.refs[BRANCH], head, name);
  }
});

test("only the owner dismisses a design finding, with a reason", async () => {
  const g = proven();
  const r = await designRecords(appOptions(g)).record(PATCH);
  assert.ok(r.ok);
  const id = r.findings[0]!;
  const gate = designRecords(appOptions(g));
  for (const [name, d, reason] of [
    ["not the owner", { by: "someone", reason: "r" }, DESIGN_FINDING_REFUSALS.notOwner],
    ["no reason", { by: OWNER, reason: " " }, DESIGN_FINDING_REFUSALS.noReason],
    ["not a finding", { by: OWNER, reason: "r", finding: "tests/J-1/a.spec.ts" }, DESIGN_RECORD_REFUSALS.badRequest],
  ] as const) {
    const before = writes(g).length;
    const x = await gate.dismiss({ repository: PRODUCT, finding: id, ...d });
    assert.equal(!x.ok && x.reason, reason, name);
    assert.equal(writes(g).length, before, name);
  }
  const ok = await gate.dismiss({ repository: PRODUCT, finding: id, by: OWNER, reason: "The border is on purpose" });
  assert.ok(ok.ok, JSON.stringify(ok));
  assert.deepEqual(await openDesignFindings(await storeOf(g)), []);
  const twice = await gate.dismiss({ repository: PRODUCT, finding: id, by: OWNER, reason: "again" });
  assert.equal(!twice.ok && twice.reason, DESIGN_FINDING_REFUSALS.notOpen);
});
