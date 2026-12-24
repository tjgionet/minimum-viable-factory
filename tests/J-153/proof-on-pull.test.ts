// J-153 (ADR-0045 point 7, J-142): the proof check is required for a job's code. Right after the gate opens a job's
// code pull request it posts `proof` on the pull request's head, and the gate merges only once every check has
// passed, this one with them. The verdict is the product's tree with the criteria the job pursues left out (allowRed):
// the pull request's own `test` check proves those; so a job that fixes a red criterion can merge, and one that would
// merge into a tree with other reds waits.
//   src/gate/product-apply.ts applyAndMerge(o.opened?(prUrl)) calls opened once, after apply and before the first
//     merge attempt; not when apply is refused. opened may refuse the merge ({ refused, detail }): then nothing is
//     merged. If opened throws, nothing is merged either: the result is pending, its detail naming the failure.
//   src/gate/job-apply-cli.ts refuses a red tree as "proof_red" (PROOF_RED), which is not counted against the agent
//     (src/store/attempts.ts COUNTED_REFUSALS) and leaves its pull request open.
//   src/gate/proof-post.ts pursuedCriteria(jobs, job) -> the criteria the job pursues (new shape: its Pursues IDs; old
//     shape: J-n#m for each of its criteria); an unknown job throws.
//   src/proof/product-verdict.ts productVerdict(repository, token?, { allowRedForJob? }) leaves that job's criteria out.
//   src/gate/job-apply-cli.ts posts it for an implementation patch, through proofPoster.
// Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { applyAndMerge } from "../../src/gate/product-apply.ts";
import { pursuedCriteria } from "../../src/gate/proof-post.ts";
import { parseProductJobs } from "../../src/build-job/product-jobs.ts";

test("opened is called once, after apply and before the first merge attempt", async () => {
  const order: string[] = [];
  const writer = {
    apply: async () => { order.push("apply"); return "https://github.com/a/b/pull/1"; },
    merge: async () => { order.push("merge"); return order.filter((x) => x === "merge").length < 2 ? { status: "pending" as const, detail: "waiting" } : { status: "merged" as const, sha: "s" }; },
  };
  const r = await applyAndMerge({ writer, patch: {}, sleep: async () => {}, attempts: 5, pollMs: 1, opened: async (pr) => { order.push(`opened ${pr}`); } });
  assert.equal(r.status, "merged");
  assert.deepEqual(order, ["apply", "opened https://github.com/a/b/pull/1", "merge", "merge"]);
});

test("opened is not called when apply is refused; a failing or refusing opened merges nothing", async () => {
  let called = false, merges = 0;
  const refused = await applyAndMerge({ writer: { apply: async () => { throw new Error("no"); }, merge: async () => ({ status: "merged" as const, sha: "s" }) }, patch: {}, sleep: async () => {}, attempts: 1, pollMs: 1, opened: async () => { called = true; } });
  assert.equal(refused.status, "refused");
  assert.equal(called, false);
  const counting = { apply: async () => "pr", merge: async () => { merges++; return { status: "merged" as const, sha: "s" }; } };
  const r = await applyAndMerge({ writer: counting, patch: {}, sleep: async () => {}, attempts: 3, pollMs: 1, opened: async () => { throw new Error("GitHub refused the check (403)"); } });
  assert.equal(r.status, "pending");
  assert.match((r as { detail: string }).detail, /403/);
  const red = await applyAndMerge({ writer: counting, patch: {}, sleep: async () => {}, attempts: 3, pollMs: 1, opened: async () => ({ refused: "proof_red", detail: "PRD-003#2 is unmet" }) });
  assert.deepEqual(red, { status: "refused", reason: "proof_red", detail: "PRD-003#2 is unmet", pr: "pr" });
  assert.equal(merges, 0);
});

test("a red tree is not counted against the agent", async () => {
  const { COUNTED_REFUSALS } = await import("../../src/store/attempts.ts");
  const { PROOF_RED } = await import("../../src/gate/proof-post.ts");
  assert.equal(PROOF_RED, "proof_red");
  assert.ok(!COUNTED_REFUSALS.includes(PROOF_RED));
});

const PRD = "# PRD-009: v9\n\n## Done when\n- It fits\n\n## Criteria\n- PRD-009-C1 Board fits [subject: board; serves 1]\n- PRD-009-C2 Cells fit [subject: cells; serves 1]\n\n## Jobs\n\n### J-50 Fit\nRequires: none. Anchors: `src/`.\nPursues: PRD-009-C1, PRD-009-C2.\n";
const GRAPH = "# Graph\n\n## Outcomes\n\n| ID | Outcome | Factory outcome |\n|---|---|---|\n| [PRD-009](prd/PRD-009-v9.md) | v9 | outcomes/v9.md |\n\n## Jobs\n\n| Job | Title | Requires | Anchors | Status |\n|---|---|---|---|---|\n| J-50 | Fit |  | `src/` | open |\n";

test("the criteria a job pursues are left out of its code's verdict", () => {
  const jobs = parseProductJobs(GRAPH, (p) => (p === "prd/PRD-009-v9.md" ? PRD : undefined));
  assert.deepEqual([...pursuedCriteria(jobs, "J-50")].sort(), ["PRD-009-C1", "PRD-009-C2"]);
  assert.throws(() => pursuedCriteria(jobs, "J-51"), /J-51/);
});

test("the gate posts proof on a job's code pull request", () => {
  const cli = readFileSync(new URL("../../src/gate/job-apply-cli.ts", import.meta.url), "utf8");
  assert.match(cli, /applyAndMerge\(\{[\s\S]*opened/);
  assert.match(cli, /proofPoster/);
  assert.match(cli, /allowRed/);
});
