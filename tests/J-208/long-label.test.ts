// J-208 (ADR-0045, ADR-0029): a criterion whose label is a little too long is not lost, and a refusal for a tag says what is wrong
// with every one of them. Found with Pong (https://github.com/tjgionet/minimum-viable-factory/actions/runs/52144909496): two labels
// were over 60 characters, the refusal said that the criterion named no outcome line, which it did, and nine jobs' revision was lost.
//   src/planning/criteria.ts  shortenSubject(line): the subject cut to 60 characters at a word, the rest as it was;
//                             servesProblem(line, lines): what is wrong with how it names its outcome lines, if anything
//   Both the product owner's plan and its revision use them, before their checks.
// No network. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { servesProblem, shortenSubject, splitCriterion } from "../../src/planning/criteria.ts";
import { checkProposal, checkServes } from "../../src/product-owner/product-owner.ts";
import { checkRevisionOutput } from "../../src/product-owner/revise.ts";

// From the run: 62 characters.
const LONG = "ball reset after life lost top position straight-down velocity";
const CUT = "ball reset after life lost top position straight-down";
const LINE = `After a life is lost a new ball starts at the top [subject: ${LONG}; serves 1, 2]`;

test("a label over 60 characters is cut at a word, and nothing else of the criterion changes", () => {
  assert.equal(shortenSubject(LINE), LINE.replace(LONG, CUT));
  assert.deepEqual(splitCriterion(shortenSubject(LINE)), { text: "After a life is lost a new ball starts at the top", subject: CUT, serves: [1, 2] });
  const exact = "a".repeat(29) + " " + "b".repeat(30);
  for (const same of ["No tag", "A [subject: ball; serves 1]", `A [subject: ${exact}; serves 1]`, `A [subject: ${"x".repeat(70)}; serves 1]`, `A [subject: ${"b@d ".repeat(20)}; serves 1]`]) assert.equal(shortenSubject(same), same);
  assert.equal(splitCriterion(shortenSubject(`A [subject: ${exact} c; serves 1]`)).subject, exact, "a word that just fits stays");
});

test("what is wrong with a tag is said as it is", () => {
  assert.equal(servesProblem("A [subject: ball; serves 2]", 2), undefined);
  assert.match(servesProblem("A", 2)!, /names no outcome line it serves/);
  assert.match(servesProblem("A [subject: ball]", 2)!, /names no outcome line it serves/);
  assert.match(servesProblem("A [subject: ball; serves 3]", 2)!, /serves line 3, but the outcome has 2/);
  const unreadable = servesProblem("A [subject: 70° ball; serves 1]", 2)!;
  assert.match(unreadable, /cannot be read.*70° ball/);
  assert.doesNotMatch(unreadable, /names no outcome line/);
});

const PRD = "# PRD-001: Game\n\n## Done when\n- The ball moves\n- It comes back\n\n## Jobs\n\n### J-1 Ball\nRequires: none. Anchors: `src/`.\n\n- The ball moves [subject: ball; serves 1]\n\n### J-2 Bat\nRequires: J-1. Anchors: `src/`.\n\n- The bat moves [subject: bat; serves 2]\n";
const revise = (...jobs: [string, string][]) => checkRevisionOutput(JSON.stringify({ jobs: jobs.map(([id, c]) => ({ id, criteria: [c] })) }), { prd: PRD, challenged: ["J-1", "J-2"], proven: [] });

test("a revision with a label that is too long is kept, and a refusal names every tag to mend at once", () => {
  const kept = revise(["J-1", LINE]);
  assert.ok(kept.ok && kept.content.includes(`[subject: ${CUT}; serves 1, 2]`), JSON.stringify(kept));
  const refused = revise(["J-1", "The ball falls"], ["J-2", "The bat turns [subject: 70° bat; serves 2]"]);
  assert.ok(!refused.ok);
  assert.match(refused.detail, /J-1.*The ball falls.*names no outcome line.*J-2.*70° bat.*cannot be read/);
});

test("a plan with a label that is too long is kept, and a refusal names every tag to mend at once", () => {
  const plan = (...criteria: string[]) => checkProposal(JSON.stringify({ repository: "acme/game", prd: { id: "PRD-001", title: "Game" }, jobs: [{ id: "J-1", title: "Ball", criteria, requires: [], anchors: ["src/"] }] }),
    { repository: "acme/game", factoryRepository: "acme/factory", productGraph: { prds: [], jobs: [] } });
  const kept = plan(LINE);
  assert.ok(kept.ok, JSON.stringify(kept));
  assert.equal(kept.proposal.jobs[0]!.criteria[0], LINE.replace(LONG, CUT));
  assert.deepEqual(checkServes(kept.proposal, 2), { ok: true });
  const bad = plan("The ball falls", "The ball turns [subject: 70° ball; serves 2]");
  assert.ok(bad.ok);
  const refused = checkServes(bad.proposal, 2);
  assert.ok(!refused.ok);
  assert.match(refused.detail, /J-1#1 names no outcome line.*J-1#2 has a tag that cannot be read/);
});
