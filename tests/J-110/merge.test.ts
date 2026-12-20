// J-110 (ADR-0030; kit SPEC section 5, "Duplicates"): a product's open design findings are merged, first by code, then
// by the groups a reporter proposes, which code checks. A merge keeps the earliest finding and links each other one to
// it with `supersedes`; the kept finding lists every job its group covered. Nothing is deleted, and a merge is not a
// dismissal: the owner still decides each kept finding.
//   src/store/design-findings.ts
//     normalizeFinding(text) -> lower case, every run of characters that are not letters or digits one space, trimmed
//     mergeExactDuplicates(store, at) -> [{ kept, merged: [ids] }]: open findings whose `what` normalizes the same
//     mergeDesignFindings(store, groups, at) -> { ok: true, merges } | { ok: false, reason, detail }, writing nothing
//       on a refusal; DESIGN_MERGE_REFUSALS { badGroup: "bad_group" }
//     openDesignFindings(store) -> each also with jobs: its own job, then those of the findings it superseded by merge
//     DESIGN_MERGE_RECORD = "design-finding-merge"
// No network calls. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DESIGN_MERGE_RECORD, DESIGN_MERGE_REFUSALS, dismissDesignFinding, mergeDesignFindings, mergeExactDuplicates, normalizeFinding, openDesignFindings, recordDesignReview,
} from "../../src/store/design-findings.ts";
import { provenJobIds } from "../../src/proof/proven.ts";
import { parseProductJobs, productStore } from "../../src/build-job/product-jobs.ts";
import { GRAPH, PRD, PRD_PATH } from "../J-103/tictactoe.ts";

const JOBS = parseProductJobs(GRAPH, (p) => (p === PRD_PATH ? PRD : undefined));
const RUN = "https://github.com/tjgionet/tictactoe/actions/runs/50580117737/job/156071185661";
const T = new Date("2026-12-20T22:00:00Z");
const f = (what: string, why = "A five-year-old would not know") => ({ what, why });

async function world() {
  const s = await productStore(JOBS);
  const ids: Record<string, string[]> = {};
  ids["J-2"] = await recordDesignReview(s, { job: "J-2", runLink: RUN, findings: [f("No turn indicator."), f("The O is pale grey")], at: T });
  ids["J-3"] = await recordDesignReview(s, { job: "J-3", runLink: RUN, findings: [f("no   turn INDICATOR"), f("There is no indicator of whose turn it is")], at: T });
  ids["J-4"] = await recordDesignReview(s, { job: "J-4", runLink: RUN, findings: [f("No turn-indicator!"), f("X and O differ by colour alone")], at: T });
  return { s, ids };
}

test("normalizing ignores case, whitespace and punctuation, and keeps letters and digits", () => {
  assert.equal(normalizeFinding("  No turn-indicator!  "), "no turn indicator");
  assert.equal(normalizeFinding("No   turn\tINDICATOR."), "no turn indicator");
  assert.equal(normalizeFinding("Text under 24px — too small"), "text under 24px too small");
  assert.equal(normalizeFinding("Écran trop petit"), "écran trop petit");
});

test("code merges exact duplicates into the earliest, which lists every job; the others are superseded, not dismissed", async () => {
  const { s, ids } = await world();
  const merges = await mergeExactDuplicates(s, T);
  assert.deepEqual(merges, [{ kept: ids["J-2"]![0], merged: [ids["J-3"]![0], ids["J-4"]![0]] }]);
  const open = await openDesignFindings(s);
  assert.deepEqual(open.map((o) => [o.id, o.jobs]), [
    [ids["J-2"]![0], ["J-2", "J-3", "J-4"]], [ids["J-2"]![1], ["J-2"]], [ids["J-3"]![1], ["J-3"]], [ids["J-4"]![1], ["J-4"]],
  ]);
  for (const id of [ids["J-3"]![0]!, ids["J-4"]![0]!]) {
    assert.equal((await s.getNode(id))?.status, "superseded");
    assert.deepEqual(await s.listEdges({ kind: "supersedes", src: ids["J-2"]![0]!, dst: id }), [{ src: ids["J-2"]![0]!, dst: id, kind: "supersedes" }]);
  }
  assert.equal((await s.listNodes({ graph: "exploration", kind: DESIGN_MERGE_RECORD })).length, 1);
  assert.equal(DESIGN_MERGE_RECORD, "design-finding-merge");
  assert.deepEqual(await mergeExactDuplicates(s, T), [], "nothing left to merge");
});

test("a reporter's groups are merged the same way, after code checks them", async () => {
  const { s, ids } = await world();
  await mergeExactDuplicates(s, T);
  const r = await mergeDesignFindings(s, [[ids["J-3"]![1]!, ids["J-2"]![0]!]], T);
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepEqual(r.merges, [{ kept: ids["J-2"]![0], merged: [ids["J-3"]![1]] }], "the earliest is kept, whatever the order given");
  const open = await openDesignFindings(s);
  assert.deepEqual(open.find((o) => o.id === ids["J-2"]![0])!.jobs, ["J-2", "J-3", "J-4"], "jobs are listed once each");
  assert.equal(open.length, 3);
  // A kept finding is dismissed as any other; its merged findings stay in the records.
  assert.ok((await dismissDesignFinding(s, ids["J-2"]![0]!, { by: "tjgionet", reason: "J-7 will add a turn indicator", at: T }, { owner: "tjgionet" })).ok);
  assert.equal((await openDesignFindings(s)).length, 2);
  assert.ok(await s.getNode(ids["J-3"]![1]!));
});

test("a bad group refuses all the groups, and nothing is merged", async () => {
  const { s, ids } = await world();
  await mergeExactDuplicates(s, T);
  const before = (await s.listNodes({ graph: "exploration" })).length;
  const closed = ids["J-3"]![0]!;
  for (const [name, groups] of [
    ["a closed finding", [[ids["J-2"]![0]!, closed]]],
    ["an unknown ID", [[ids["J-2"]![0]!, "00000000-0000-4000-8000-000000000000"]]],
    ["not a design finding", [[ids["J-2"]![0]!, "J-2"]]],
    ["one finding twice in a group", [[ids["J-2"]![1]!, ids["J-2"]![1]!]]],
    ["one finding in two groups", [[ids["J-2"]![0]!, ids["J-3"]![1]!], [ids["J-3"]![1]!, ids["J-4"]![1]!]]],
    ["a group of one", [[ids["J-2"]![0]!]]],
    ["a good group, then a bad one", [[ids["J-2"]![1]!, ids["J-4"]![1]!], [ids["J-2"]![0]!]]],
  ] as const) {
    const r = await mergeDesignFindings(s, groups as any, T);
    assert.equal(!r.ok && r.reason, DESIGN_MERGE_REFUSALS.badGroup, name);
    assert.equal((await s.listNodes({ graph: "exploration" })).length, before, name);
  }
  assert.equal((await openDesignFindings(s)).length, 4);
  assert.deepEqual(await mergeDesignFindings(s, [], T), { ok: true, merges: [] });
});

test("merging changes neither proof nor challenges", async () => {
  const { s, ids } = await world();
  const proven = await provenJobIds(s, ["integration"], T);
  await mergeExactDuplicates(s, T);
  await mergeDesignFindings(s, [[ids["J-2"]![1]!, ids["J-4"]![1]!]], T);
  assert.deepEqual(await provenJobIds(s, ["integration"], T), proven);
  assert.deepEqual(await s.listEdges({ kind: "challenges" }), []);
});
