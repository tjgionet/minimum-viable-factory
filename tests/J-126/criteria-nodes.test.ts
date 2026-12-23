// J-126 (ADR-0042): criteria are graph nodes with a subject.
//   src/planning/criteria.ts
//     splitCriterion(line) -> { text, subject? }: a trailing "[subject: <label>]" is the subject, lowercased; the text
//       is kept without it. A subject is lowercase words, digits and hyphens, at most 60 characters; a malformed one,
//       or a tag that does not end the criterion, throws.
//     criteriaOf(jobs) -> [{ id: "<job>#<n>", job, text, subject? }], n counting from 1 in the job's list
//   src/reviewer/reviewer.ts prdJobs and src/build-job/product-jobs.ts parseProductJobs give criteria without the tag
//     and, when any criterion of a job has one, `subjects` lined up with them; a job with none has no `subjects`.
//   src/build-job/product-jobs.ts productStore adds each criterion as a node: graph "prd", kind CRITERION_NODE
//     ("criterion"), id "<job>#<n>", payload { job, text, subject? }.
// No network calls. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { criteriaOf, splitCriterion } from "../../src/planning/criteria.ts";
import { prdJobs } from "../../src/reviewer/reviewer.ts";
import { CRITERION_NODE, parseProductJobs, productStore } from "../../src/build-job/product-jobs.ts";
import { GRAPH, PRD, PRD_PATH } from "../J-103/tictactoe.ts";

test("a trailing subject tag is read and stripped; a malformed one is refused", () => {
  assert.deepEqual(splitCriterion("The bot moves about one second later [subject: Robot turn timing]"), { text: "The bot moves about one second later", subject: "robot turn timing" });
  assert.deepEqual(splitCriterion("No tag here"), { text: "No tag here" });
  assert.throws(() => splitCriterion("Bad [subject: Robot_turn!]"));
  assert.throws(() => splitCriterion("Tag [subject: x] not at the end"));
  assert.throws(() => splitCriterion(`Too long [subject: ${"a".repeat(61)}]`));
});

const TAGGED = PRD.replace("- After every valid player move the bot places its mark (O) in a randomly chosen empty cell",
  "- After every valid player move the bot places its mark (O) in a randomly chosen empty cell [subject: robot move]");

test("the PRD parsers keep criteria without the tag, and line subjects up with them", () => {
  const j4 = prdJobs(TAGGED).find((j) => j.id === "J-4")!;
  assert.equal(j4.criteria[0], "After every valid player move the bot places its mark (O) in a randomly chosen empty cell");
  assert.deepEqual(j4.subjects, ["robot move", undefined, undefined]);
  assert.equal("subjects" in prdJobs(TAGGED).find((j) => j.id === "J-3")!, false, "a job with no subject keeps no subjects field");
  assert.equal(prdJobs(PRD).some((j) => "subjects" in j), false, "an untagged PRD reads as before");
  const jobs = parseProductJobs(GRAPH, (p) => (p === PRD_PATH ? TAGGED : undefined));
  assert.deepEqual(jobs.find((j) => j.id === "J-4")!.subjects, ["robot move", undefined, undefined]);
});

test("each criterion is a node of the product graph, with its job and subject", async () => {
  const jobs = parseProductJobs(GRAPH, (p) => (p === PRD_PATH ? TAGGED : undefined));
  const nodes = criteriaOf(jobs);
  assert.equal(nodes.find((n) => n.id === "J-4#1")?.subject, "robot move");
  assert.equal(nodes.find((n) => n.id === "J-4#2")?.subject, undefined);
  const store = await productStore(jobs);
  const n = await store.getNode("J-4#1");
  assert.equal(n?.graph, "prd");
  assert.equal(n?.kind, CRITERION_NODE);
  assert.deepEqual(n?.payload, { job: "J-4", text: jobs.find((j) => j.id === "J-4")!.criteria[0], subject: "robot move" });
  assert.equal((await store.listNodes({ graph: "prd", kind: CRITERION_NODE })).length, jobs.reduce((s, j) => s + j.criteria.length, 0));
  assert.deepEqual((await store.listNodes({ graph: "prd", kind: "job" })).map((j) => j.id), jobs.map((j) => j.id), "jobs are unchanged");
});
