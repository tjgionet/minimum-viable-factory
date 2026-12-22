// J-112 (ADR-0032 point 5: a stale finding is left out "until a new review confirms or supersedes it"): a finding
// that others were merged into (J-110) is current while any finding in it is, so a newer review that says the same
// thing confirms an older, stale one. Only open findings are ever reported stale. And GitHub's change list is read
// only from a 200 answer.
//   src/proof/stale.ts staleDesignFindings(store, changedSince) -> Set of open finding IDs
//   src/store/design-findings.ts mergeExactDuplicates, dismissDesignFinding
//   src/store/github-compare.ts githubChangedSince(call, head)
// No network calls. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { staleDesignFindings } from "../../src/proof/stale.ts";
import { dismissDesignFinding, mergeExactDuplicates, openDesignFindings, recordDesignReview } from "../../src/store/design-findings.ts";
import { githubChangedSince } from "../../src/store/github-compare.ts";
import { githubApiCall } from "../../src/store/github-records.ts";
import { C1, C2, changes, job, NOW, RUN1, RUN2, run, storeOf, T1, T2 } from "./fixture.ts";

test("a newer review that says the same thing confirms an older, stale finding", async () => {
  const s = await storeOf([job("J-1", ["src/"])]);
  await run(s, "J-1", { at: T1, commit: C1, runLink: RUN1 });
  await run(s, "J-1", { at: T2, commit: C2, runLink: RUN2 });
  const [old] = await recordDesignReview(s, { job: "J-1", runLink: RUN1, findings: [{ what: "Pale O", why: "w" }], at: T1 });
  const changed = changes({ [C1]: ["src/game.ts"], [C2]: [] }).changedSince;
  assert.deepEqual([...await staleDesignFindings(s, changed)], [old]);

  const [again] = await recordDesignReview(s, { job: "J-1", runLink: RUN2, findings: [{ what: "pale O!", why: "w" }], at: T2 });
  assert.deepEqual(await mergeExactDuplicates(s, NOW), [{ kept: old, merged: [again] }]);
  assert.deepEqual([...await staleDesignFindings(s, changed)], [], "the kept finding is current: the newer one confirms it");
  assert.deepEqual((await openDesignFindings(s, { stale: await staleDesignFindings(s, changed) })).map((f) => f.id), [old]);
});

test("only open findings are reported stale", async () => {
  const s = await storeOf([job("J-1", ["src/"])]);
  await run(s, "J-1", { at: T1, commit: C1, runLink: RUN1 });
  const [a, b] = await recordDesignReview(s, { job: "J-1", runLink: RUN1, findings: [{ what: "a", why: "w" }, { what: "b", why: "w" }], at: T1 });
  const dismissed = await dismissDesignFinding(s, a!, { by: "tjgionet", reason: "fixed in v2", at: NOW }, { owner: "tjgionet" });
  assert.ok(dismissed.ok);
  assert.deepEqual([...await staleDesignFindings(s, changes({ [C1]: ["src/game.ts"] }).changedSince)], [b]);
});

test("a change list is read only from a 200 answer", async () => {
  for (const status of [201, 203, 404, 500]) {
    const fetch = async () => new Response(JSON.stringify({ status: "ahead", files: [{ filename: "src/a.ts" }] }), { status, headers: { "content-type": "application/json" } });
    const files = await githubChangedSince(githubApiCall(fetch as any, "tjgionet/tictactoe"), "HEAD")("a".repeat(40));
    assert.equal(files, undefined, String(status));
  }
});
