// J-145 (ADR-0046 points 2 to 4): a model reads each change against what it touches, and comments; a finding it places
// in one of the owner's four cases holds the change until the owner dismisses it or a fix lands. The model only
// escalates; it never passes a change.
//   src/consistency/review.ts
//     reviewNeeded(paths): a change to adr/, prd/, jobs/, enterprise/, AGENTS.md, README.md or an agent's
//       instructions (src/product-owner/product-owner.ts, src/build-job/build-job.ts, src/reviewer/reviewer.ts).
//     CONSISTENCY_REVIEW_INSTRUCTIONS: names the four cases: "intent", "outcome", "next-release", "contradiction".
//     parseFindings(output) -> { file, line, finding, case }[]: case is one of the four or null; malformed output throws.
//     holds(findings): those with a case. statusFor(findings, dismissed) -> "success" | "failure": failure only when a
//       finding holds and the owner has not dismissed it (re-running the review with dismiss: true).
//   No code reads the pull request's description, title, comments or labels (J-101): the change is read with git.
//     commentBody(findings, o?: { skipped?: string }) -> the pull request comment.
//     overCap(runsToday, cap): the daily cap (ADR-0046 point 4).
//   .github/workflows/consistency-review.yml: started for a pull request number; the job that reaches the model
//   writes nothing; a job with no AWS access comments and sets the status "consistency-review".
// Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { commentBody, CONSISTENCY_REVIEW_INSTRUCTIONS, holds, overCap, parseFindings, reviewNeeded, statusFor } from "../../src/consistency/review.ts";

test("the model reads only changes to decisions, mandates, jobs and agents' instructions", () => {
  assert.ok(reviewNeeded(["adr/ADR-0048-x.md"]));
  assert.ok(reviewNeeded(["src/gate/x.ts", "src/reviewer/reviewer.ts"]));
  assert.ok(reviewNeeded(["AGENTS.md"]));
  assert.ok(!reviewNeeded(["src/gate/x.ts", "tests/J-1/a.test.ts"]));
});

test("findings comment; only the four cases hold, until the owner dismisses them", () => {
  for (const c of ["intent", "outcome", "next-release", "contradiction"]) assert.match(CONSISTENCY_REVIEW_INSTRUCTIONS, new RegExp(`"${c}"`));
  const f = parseFindings(JSON.stringify({ findings: [
    { file: "adr/ADR-0048-x.md", line: 12, finding: "says jobs are proven; ADR-0047 says they are not", case: "contradiction" },
    { file: "README.md", line: 3, finding: "a typo", case: null },
    { file: "AGENTS.md", line: 9, finding: "an unknown case is no case", case: "style" },
  ] }));
  assert.deepEqual(f.map((x) => x.case), ["contradiction", null, null]);
  assert.equal(holds(f).length, 1);
  assert.equal(statusFor(f, false), "failure");
  assert.equal(statusFor(f, true), "success", "the owner dismissed it");
  assert.equal(statusFor(f.filter((x) => x.case === null), false), "success", "comments never hold");
  assert.throws(() => parseFindings("not json"));
  const body = commentBody(f);
  assert.match(body, /adr\/ADR-0048-x\.md:12/);
  assert.match(body, /holds this pull request/);
  assert.match(commentBody([], { skipped: "the daily cap of 10 runs is reached" }), /skipped/);
});

test("spend is capped per day", () => {
  assert.equal(overCap(9, 10), false);
  assert.equal(overCap(10, 10), true);
});

test("the workflow keeps the model's job from writing, and a job with no AWS comments and sets the status", () => {
  const wf = readFileSync(new URL("../../.github/workflows/consistency-review.yml", import.meta.url), "utf8");
  assert.match(wf, /workflow_dispatch:/);
  assert.match(wf, /node src\/consistency\/review-cli\.ts/);
  assert.match(wf, /node src\/consistency\/review-post-cli\.ts/);
  const review = wf.slice(wf.indexOf("  review:"), wf.indexOf("  post:"));
  assert.doesNotMatch(review, /pull-requests: write|statuses: write|contents: write/, "the job that reaches the model writes nothing");
  const post = wf.slice(wf.indexOf("  post:"));
  assert.match(post, /statuses: write/);
  assert.doesNotMatch(post, /id-token: write|AWS_ROLE_ARN/);
});
