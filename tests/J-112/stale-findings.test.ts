// J-112 (ADR-0032 point 5; kit SPEC section 5, "Staleness"): a design finding is stale when a file under its job's
// anchors changed after the commit it was observed at. Its commit is the commit its run was recorded at. Stale is
// shown, not closed: the finding stays open in the records, but is left out of the owner's list and of merging.
//   src/proof/stale.ts
//     type ChangedSince = (commit) => Promise<readonly string[] | undefined>
//       The files changed on the product's main since a commit; undefined when that cannot be told.
//     staleDesignFindings(store, changedSince) -> Promise<Set<string>>: the IDs of the open design findings that are
//       stale. A finding is stale when its run has no recorded commit, when changedSince answers undefined, or when
//       a changed file is under one of its job's anchors (an anchor ending in "/" is a folder, any other a file).
//       changedSince is asked about each commit at most once.
//   src/store/design-findings.ts
//     openDesignFindings(store, { stale }?) -> the open findings, without those in stale
//     mergeExactDuplicates(store, at, { skip }?) -> code's merge, leaving the findings in skip out
// No network calls. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { staleDesignFindings } from "../../src/proof/stale.ts";
import { mergeExactDuplicates, openDesignFindings, recordDesignReview } from "../../src/store/design-findings.ts";
import { C1, C2, changes, job, NOW, RUN1, RUN2, RUN3, run, storeOf, T1, T2 } from "./fixture.ts";

const finding = async (s: Awaited<ReturnType<typeof storeOf>>, id: string, runLink: string, what = `${id} looks wrong`) =>
  (await recordDesignReview(s, { job: id, runLink, findings: [{ what, why: "a child cannot tell" }], at: NOW }))[0]!;

test("after a change to src/, a finding on a job anchored at src/ is stale and one on a job anchored elsewhere is not", async () => {
  const s = await storeOf([job("J-1", ["src/"]), job("J-2", ["docs/help.md"])]);
  await run(s, "J-1", { at: T1, commit: C1, runLink: RUN1 });
  await run(s, "J-2", { at: T1, commit: C1, runLink: RUN1 });
  const f1 = await finding(s, "J-1", RUN1);
  const f2 = await finding(s, "J-2", RUN1);

  const { changedSince, asked } = changes({ [C1]: ["src/game.ts"] });
  const stale = await staleDesignFindings(s, changedSince);
  assert.deepEqual([...stale], [f1]);
  assert.equal(asked.get(C1), 1, "each commit is asked about once");

  assert.deepEqual((await openDesignFindings(s, { stale })).map((f) => f.id), [f2], "the owner's list leaves the stale finding out");
  assert.deepEqual((await openDesignFindings(s)).map((f) => f.id), [f1, f2], "the records still hold it");
  assert.equal((await s.getNode(f1))?.status, "open", "stale is shown, not closed");

  const nothing = await staleDesignFindings(s, changes({ [C1]: [] }).changedSince);
  assert.equal(nothing.size, 0, "with no change since, nothing is stale");
});

test("a file anchor matches only that file; a folder anchor matches what is under it", async () => {
  const s = await storeOf([job("J-1", ["src/board.ts"]), job("J-2", ["src/"]), job("J-3", ["index.html"])]);
  for (const id of ["J-1", "J-2", "J-3"]) await run(s, id, { at: T1, commit: C1, runLink: RUN1 });
  const f1 = await finding(s, "J-1", RUN1);
  const f2 = await finding(s, "J-2", RUN1);
  await finding(s, "J-3", RUN1);

  const near = await staleDesignFindings(s, changes({ [C1]: ["src/board.ts.orig", "srcx/a.ts", "index.html.bak", "docs/index.html"] }).changedSince);
  assert.deepEqual([...near], [f2], "src/board.ts.orig is under src/, but is not src/board.ts");

  const exact = await staleDesignFindings(s, changes({ [C1]: ["src/board.ts"] }).changedSince);
  assert.deepEqual([...exact].sort(), [f1, f2].sort());
});

test("a finding's commit is the one its run was recorded at", async () => {
  const s = await storeOf([job("J-1", ["src/"])]);
  await run(s, "J-1", { at: T1, commit: C1, runLink: RUN1 });
  await run(s, "J-1", { at: T2, commit: C2, runLink: RUN2 });
  const old = await finding(s, "J-1", RUN1, "old");
  const current = await finding(s, "J-1", RUN2, "current");
  const stale = await staleDesignFindings(s, changes({ [C1]: ["src/game.ts"], [C2]: [] }).changedSince);
  assert.ok(stale.has(old));
  assert.ok(!stale.has(current));
});

test("a finding whose commit cannot be told, or whose changes cannot be read, is stale: never a false current", async () => {
  const s = await storeOf([job("J-1", ["src/"])]);
  await run(s, "J-1", { at: T1, commit: C1, runLink: RUN1 });
  const unrecorded = await finding(s, "J-1", RUN3, "read from a run with no recorded commit");
  const recorded = await finding(s, "J-1", RUN1, "read from a recorded run");
  const none = await staleDesignFindings(s, changes({ [C1]: [] }).changedSince);
  assert.deepEqual([...none], [unrecorded]);
  const unreadable = await staleDesignFindings(s, changes({}).changedSince);
  assert.deepEqual([...unreadable].sort(), [unrecorded, recorded].sort());
});

test("code's exact merge leaves stale findings out", async () => {
  const s = await storeOf([job("J-1", ["src/"]), job("J-2", ["docs/"]), job("J-3", ["docs/"])]);
  for (const id of ["J-1", "J-2", "J-3"]) await run(s, id, { at: T1, commit: C1, runLink: RUN1 });
  const a = await finding(s, "J-1", RUN1, "No turn indicator");
  const b = await finding(s, "J-2", RUN1, "no turn indicator!");
  const c = await finding(s, "J-3", RUN1, "No turn indicator.");
  const stale = await staleDesignFindings(s, changes({ [C1]: ["src/game.ts"] }).changedSince);
  assert.deepEqual([...stale], [a]);
  const merges = await mergeExactDuplicates(s, NOW, { skip: stale });
  assert.deepEqual(merges, [{ kept: b, merged: [c] }]);
  assert.equal((await s.getNode(a))?.status, "open");
});
