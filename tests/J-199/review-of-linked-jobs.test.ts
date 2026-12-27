// J-199 (ADR-0025, ADR-0029): a review of jobs whose criteria name outcome lines is recorded, and the Reviewer sees the jobs it is
// not reviewing. Found with Pong (https://github.com/tjgionet/minimum-viable-factory/actions/runs/52066735374): its 19 findings
// were lost, because a job read from a PRD with "serves" carries a field the recorder refuses; and two of them said that no job
// covers touch or keyboard input, which J-3 and J-4 do, because the Reviewer was shown only the nine jobs under review.
//   src/reviewer/review-patch.ts  encodeReviewPatch hands over a job's id, title and criteria, and nothing else
//   src/reviewer/reviewer.ts      reviewCriteria's `others`: the outcome's other jobs, by title, as data, under REVIEWER_OTHER_JOBS_RULES
//   src/reviewer/review-run.ts    gives them
// No network. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { prdJobs } from "../../src/planning/prd.ts";
import { decodeReviewPatch, encodeReviewPatch } from "../../src/reviewer/review-patch.ts";
import { REVIEWER_OTHER_JOBS_RULES, reviewCriteria } from "../../src/reviewer/reviewer.ts";

const PRD = "# PRD-001: Game\n\n## Done when\n- The ball moves\n\n## Jobs\n\n### J-1 Ball\nRequires: none. Anchors: `src/`.\n\n- The ball moves [subject: ball; serves 1]\n";

test("a review of a job whose criteria name outcome lines reaches the recorder whole", () => {
  const jobs = prdJobs(PRD);
  assert.ok(jobs[0]!.serves, "the job read from the PRD carries its lines");
  const patch = { repository: "acme/game", outcome: "outcomes/game.md", prd: "prd/PRD-001-game.md", jobs, challenges: [{ job: "J-1", missing: "m", why: "w" }] };
  const back = decodeReviewPatch(encodeReviewPatch(patch as any));
  assert.deepEqual(back.jobs, [{ id: "J-1", title: "Ball", criteria: jobs[0]!.criteria }]);
  assert.deepEqual(back.challenges, patch.challenges);
});

test("the Reviewer is shown the outcome's other jobs, and may not raise a challenge on them", async () => {
  const outcome = { file: "outcomes/game.md", text: "# Game\n\nPersonas: a child\nRepository: acme/game\n\nA game.\n\n## Done when\n- The ball moves\n" };
  const run = async (others: any, reply: unknown) => {
    let prompt = "";
    const call: any = async (r: any) => { prompt = r.prompt; return { output: JSON.stringify(reply), calls: [], tokens: 1, costUsd: 0 }; };
    const r = await reviewCriteria({ intentId: "I", outcome, jobs: [{ id: "J-2", title: "Ball", criteria: ["The ball moves"] }], others, call, marker: "M".repeat(32) });
    return { r, prompt };
  };
  const others = [{ id: "J-1", title: "A finger drags the bumper", criteria: ["Not shown (J-103)"] }];
  const shown = await run(others, { challenges: [] });
  assert.ok(shown.r.ok);
  assert.ok(!shown.prompt.includes("Not shown (J-103)"), "their criteria are not sent");
  assert.ok(shown.prompt.includes("A finger drags the bumper") && shown.prompt.includes(REVIEWER_OTHER_JOBS_RULES));
  assert.match(REVIEWER_OTHER_JOBS_RULES, /what one of them covers is not missing/);
  assert.equal((await run(others, { challenges: [{ job: "J-1", missing: "m", why: "w" }] })).r.ok, false);
  assert.ok(!(await run([], { challenges: [] })).prompt.includes(REVIEWER_OTHER_JOBS_RULES));
  assert.match(readFileSync(new URL("../../src/reviewer/review-run.ts", import.meta.url), "utf8"), /others,/);
});
