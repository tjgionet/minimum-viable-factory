// J-109 (ADR-0026): what the design reviewer finds is recorded in the product's records as design findings, which wait
// for the owner and never make a job unproven. A job is read again only when new evidence is recorded for it.
//   src/store/design-findings.ts
//     DESIGN_FINDING_RECORD = "design-finding", DESIGN_REVIEW_RECORD = "design-review"
//     DESIGN_FINDING_REFUSALS { notAFinding: "not_a_finding", notOpen: "not_open", notOwner: "not_owner", noReason: "no_reason" }
//     designReviewTargets(store, jobIds, requiredChecks, now) -> [{ job, runLink }]: each proven job, with the link of
//       its latest passing integration run, that no design review has read with that link
//     recordDesignReview(store, { job, runLink, findings: [{ what, why }], at }) -> the findings' IDs
//     openDesignFindings(store) -> [{ id, job, what, why, runLink }]
//     dismissDesignFinding(store, id, { by, reason, at }, { owner }) -> { ok: true } | { ok: false, reason, detail }
// No network calls. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DESIGN_FINDING_RECORD, DESIGN_FINDING_REFUSALS, DESIGN_REVIEW_RECORD, designReviewTargets, dismissDesignFinding, openDesignFindings, recordDesignReview,
} from "../../src/store/design-findings.ts";
import { parseProductJobs, productStore } from "../../src/build-job/product-jobs.ts";
import { provenJobIds } from "../../src/proof/proven.ts";
import type { CheckType } from "../../src/store/graph-store.ts";
import { GRAPH, line, PRD, PRD_PATH, reader } from "../J-106/records-fake.ts";

const JOBS = parseProductJobs(GRAPH, (p) => (p === PRD_PATH ? PRD : undefined));
const IDS = JOBS.map((j) => j.id);
const CHECKS: CheckType[] = ["integration", "type_check"];
const T = new Date("2026-12-20T20:00:00Z");
const RUN1 = "https://github.com/tjgionet/tictactoe/actions/runs/1/job/11";
const RUN2 = "https://github.com/tjgionet/tictactoe/actions/runs/2/job/22";
const ev = (checkType: string, runLink: string, at: string, passed = true) =>
  line({ op: "evidence", evidence: { testNode: "tests/J-1/a.test.ts", checkType, runAt: at, passed, commit: "c".repeat(40), runLink } });
/** J-1 proven by a passing run of its tests and its type check. */
const J1_PROVEN = {
  "state/nodes.jsonl": line({ op: "node", node: { id: "tests/J-1/a.test.ts", graph: "exploration", kind: "test", title: "a", status: "open" } }),
  "state/edges.jsonl": line({ op: "edge", edge: { src: "tests/J-1/a.test.ts", dst: "J-1", kind: "proves" } }),
  "state/evidence.jsonl": ev("integration", RUN1, "2026-12-19T16:07:32.000Z") + ev("type_check", RUN1.replace("/11", "/12"), "2026-12-19T16:07:32.000Z"),
};
const store = (files: Record<string, string> = J1_PROVEN) => productStore(JOBS, reader(files));
const OWNER = "tjgionet";

test("a proven job not yet read is a target, with its latest passing integration run; an unproven job is not", async () => {
  assert.deepEqual(await designReviewTargets(await store({}), IDS, CHECKS, T), []);
  assert.deepEqual(await designReviewTargets(await store(), IDS, CHECKS, T), [{ job: "J-1", runLink: RUN1 }]);
  // Tests passed but no type check: not proven, so not read.
  const untyped = { ...J1_PROVEN, "state/evidence.jsonl": ev("integration", RUN1, "2026-12-19T16:07:32.000Z") };
  assert.deepEqual(await designReviewTargets(await store(untyped), IDS, CHECKS, T), []);
  // The run whose screenshots are read is the tests' run, not a later type check's or a later failing one's.
  const later = { ...J1_PROVEN, "state/evidence.jsonl": J1_PROVEN["state/evidence.jsonl"] +
    ev("type_check", RUN2, "2026-12-20T09:00:00.000Z") + ev("integration", RUN2.replace("/2/", "/3/"), "2026-12-20T08:00:00.000Z", false) +
    ev("integration", RUN2.replace("/2/", "/4/"), "2026-12-20T08:30:00.000Z") };
  assert.deepEqual(await designReviewTargets(await store(later), IDS, CHECKS, T), [{ job: "J-1", runLink: RUN2.replace("/2/", "/4/") }]);
});

test("findings are recorded, wait for the owner, and never make the job unproven or challenge it", async () => {
  const s = await store();
  const ids = await recordDesignReview(s, { job: "J-1", runLink: RUN1, findings: [
    { what: "The New Game button is grey on grey", why: "A child cannot find it" },
    { what: "X and O are the same colour", why: "A child cannot tell them apart" },
  ], at: T });
  assert.equal(ids.length, 2);
  for (const id of ids) {
    const n = await s.getNode(id);
    assert.equal(n?.kind, DESIGN_FINDING_RECORD);
    assert.equal(n?.status, "open");
  }
  assert.equal(DESIGN_FINDING_RECORD, "design-finding");
  assert.equal(DESIGN_REVIEW_RECORD, "design-review");
  assert.equal((await s.listNodes({ graph: "exploration" })).filter((n) => n.kind === DESIGN_REVIEW_RECORD).length, 1);
  assert.deepEqual(await provenJobIds(s, CHECKS, T), ["J-1"], "J-1 stays proven");
  assert.deepEqual(await s.listEdges({ kind: "challenges" }), [], "a design finding is not a challenge");
  assert.deepEqual((await openDesignFindings(s)).map((f) => [f.id, f.job, f.what, f.runLink]), [
    [ids[0], "J-1", "The New Game button is grey on grey", RUN1], [ids[1], "J-1", "X and O are the same colour", RUN1],
  ]);
});

test("a job read with its latest evidence is not a target again, until new evidence is recorded", async () => {
  const s = await store();
  await recordDesignReview(s, { job: "J-1", runLink: RUN1, findings: [], at: T });
  assert.deepEqual(await designReviewTargets(s, IDS, CHECKS, T), [], "a review with no findings still counts as read");
  const later = await store({ ...J1_PROVEN, "state/evidence.jsonl": J1_PROVEN["state/evidence.jsonl"] + ev("integration", RUN2, "2026-12-20T10:00:00.000Z") });
  await recordDesignReview(later, { job: "J-1", runLink: RUN1, findings: [], at: T });
  assert.deepEqual(await designReviewTargets(later, IDS, CHECKS, T), [{ job: "J-1", runLink: RUN2 }]);
});

test("only the owner, with a reason, dismisses only an open design finding", async () => {
  const s = await store();
  const [id] = await recordDesignReview(s, { job: "J-1", runLink: RUN1, findings: [{ what: "w", why: "y" }], at: T });
  const d = { by: OWNER, reason: "The grey matches the brand", at: T };
  assert.deepEqual(await dismissDesignFinding(s, id!, { ...d, by: "someone" }, { owner: OWNER }).then((r) => !r.ok && r.reason), DESIGN_FINDING_REFUSALS.notOwner);
  assert.deepEqual(await dismissDesignFinding(s, id!, { ...d, reason: " " }, { owner: OWNER }).then((r) => !r.ok && r.reason), DESIGN_FINDING_REFUSALS.noReason);
  assert.deepEqual(await dismissDesignFinding(s, "tests/J-1/a.test.ts", d, { owner: OWNER }).then((r) => !r.ok && r.reason), DESIGN_FINDING_REFUSALS.notAFinding);
  assert.deepEqual(await dismissDesignFinding(s, "nope", d, { owner: OWNER }).then((r) => !r.ok && r.reason), DESIGN_FINDING_REFUSALS.notAFinding);
  assert.deepEqual((await openDesignFindings(s)).length, 1, "the refusals changed nothing");
  assert.deepEqual(await dismissDesignFinding(s, id!, { ...d, by: "TJGionet" }, { owner: OWNER }), { ok: true });
  assert.deepEqual(await openDesignFindings(s), []);
  assert.equal((await s.getNode(id!))?.status, "superseded");
  assert.deepEqual(await dismissDesignFinding(s, id!, d, { owner: OWNER }).then((r) => !r.ok && r.reason), DESIGN_FINDING_REFUSALS.notOpen);
});

test("a bad review record is refused and nothing is written", async () => {
  const s = await store();
  const before = (await s.listNodes({ graph: "exploration" })).length;
  for (const [name, r] of [
    ["unknown job", { job: "J-9", runLink: RUN1, findings: [], at: T }],
    ["bad job ID", { job: "J-1; rm", runLink: RUN1, findings: [], at: T }],
    ["not a link", { job: "J-1", runLink: "run 1", findings: [], at: T }],
    ["empty what", { job: "J-1", runLink: RUN1, findings: [{ what: "", why: "y" }], at: T }],
  ] as const) {
    await assert.rejects(recordDesignReview(s, r as any), Error, name);
  }
  assert.equal((await s.listNodes({ graph: "exploration" })).length, before);
});
