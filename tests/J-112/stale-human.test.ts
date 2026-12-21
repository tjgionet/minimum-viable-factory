// J-112 (ADR-0032 point 5): `human` evidence is not re-run by CI, so it goes stale by code: when a file under the
// anchors of a job its test proves changed after the commit it was recorded at. Stale `human` evidence does not count
// toward proof. Evidence of every other check type is re-recorded from main's runs (J-111) and is never stale here.
//   src/proof/stale.ts
//     staleEvidence(store, changedSince) -> Promise<(testNode, evidence) => boolean>
//       true for `human` evidence with no commit, whose changes cannot be read, or with a changed file under the
//       anchors of a job its test node proves; false for every other check type. It asks changedSince about the
//       commits of the store's `human` evidence before it answers; evidence at any other commit is stale.
//   src/proof/proven.ts
//     provenJobIds(store, requiredChecks, now, { stale }?): evidence for which stale answers true is left out.
// No network calls. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { staleEvidence } from "../../src/proof/stale.ts";
import { provenJobIds } from "../../src/proof/proven.ts";
import type { CheckType, Evidence } from "../../src/store/graph-store.ts";
import { C1, C2, changes, job, NOW, RUN1, RUN2, run, storeOf, T1, T2, testOf } from "./fixture.ts";

const CHECKS: CheckType[] = ["integration", "human"];

test("stale human evidence does not count toward proof; current human evidence does", async () => {
  const s = await storeOf([job("J-1", ["src/"]), job("J-2", ["docs/"])]);
  for (const id of ["J-1", "J-2"]) {
    await run(s, id, { at: T1, commit: C1, runLink: RUN1, checks: ["human"] });
    await run(s, id, { at: T2, commit: C2, runLink: RUN2, checks: ["integration"] });
  }
  const stale = await staleEvidence(s, changes({ [C1]: ["src/game.ts"], [C2]: [] }).changedSince);
  assert.deepEqual(await provenJobIds(s, CHECKS, NOW), ["J-1", "J-2"], "without staleness, both");
  assert.deepEqual(await provenJobIds(s, CHECKS, NOW, { stale }), ["J-2"], "J-1's human check was observed before src/ changed");

  const none = await staleEvidence(s, changes({ [C1]: [], [C2]: [] }).changedSince);
  assert.deepEqual(await provenJobIds(s, CHECKS, NOW, { stale: none }), ["J-1", "J-2"]);
});

test("only human evidence goes stale; human evidence with no commit or unreadable changes is stale", async () => {
  const s = await storeOf([job("J-1", ["src/"])]);
  await run(s, "J-1", { at: T1, commit: C1, runLink: RUN1, checks: ["integration", "type_check", "human"] });
  await run(s, "J-1", { at: T2, commit: C2, runLink: RUN2, checks: ["human"] });
  const stale = await staleEvidence(s, changes({ [C1]: ["src/game.ts"], [C2]: [] }).changedSince);
  const ev = (checkType: CheckType, commit?: string): Evidence =>
    ({ testNode: testOf("J-1"), checkType, runAt: T1, passed: true, runLink: RUN1, ...(commit !== undefined ? { commit } : {}) });
  assert.equal(stale(testOf("J-1"), ev("integration", C1)), false, "CI evidence is re-recorded from main, not aged");
  assert.equal(stale(testOf("J-1"), ev("type_check", C1)), false);
  assert.equal(stale(testOf("J-1"), ev("human", C1)), true);
  assert.equal(stale(testOf("J-1"), ev("human", C2)), false, "nothing changed since C2");
  assert.equal(stale(testOf("J-1"), ev("human")), true, "no commit: cannot be shown current");
  assert.equal(stale(testOf("J-1"), ev("human", "3".repeat(40))), true, "a commit not asked about: cannot be shown current");

  const unreadable = await staleEvidence(s, changes({}).changedSince);
  assert.equal(unreadable(testOf("J-1"), ev("human", C2)), true);
});
