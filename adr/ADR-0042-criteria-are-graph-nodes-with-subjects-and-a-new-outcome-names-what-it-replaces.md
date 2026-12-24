# ADR-0042: Criteria are graph nodes with a subject, and a new outcome names the criteria it replaces

Status: Accepted by the owner, 2026-12-23.

Fixes: how criteria are related and replaced

Kit lineage: [SPEC section 2 (the graph), section 5 (E5 coverage; "exact before similar"), section 6 (tests prove criteria)](https://github.com/tjgionet/machines-that-learn/blob/main/kit/SPEC.md), [ADR-0040](ADR-0040-planning-agents-see-the-locked-tests-they-could-conflict-with.md), [ADR-0041](ADR-0041-a-test-changes-only-under-a-rule-the-gate-checks.md).

## Context

The product graph holds outcomes, PRDs, jobs and the tests that prove jobs. A job's criteria are lines of text inside it. So the graph cannot say that two criteria are about the same thing, and it cannot say that a later outcome changed an earlier one.

- **Tic Tac Toe's 146 criteria (v1 to v6, 2026-12-23) held five pairs that contradict each other, both still live:**
  - J-4's 100 to 500 ms against J-28's 0.8 to 1.2 s;
  - J-9's panel hidden during play against J-15's panel always visible;
  - J-5's text result against J-22's pictures only;
  - J-10's and J-17's tappable look against J-30's dimmed board;
  - J-7's title against v4's "no words".
- **The owner had settled four of them, by approving a later outcome, without being asked about the earlier criterion.** The fifth was never raised until the criteria were mapped by hand.
- **Each settled contradiction surfaced later, as a failed build:** a locked test under the old criterion failed against the new code. That cost refused builds and one owner approval per test.
- **The owner wants to be asked only when a new request contradicts an earlier decision, and only once.** The graph cannot find those moments today.

## Decision

1. **Criteria are nodes of the product graph.** Each belongs to one job and, through it, to one outcome. A test proves the criteria it covers, not only its job. So each outcome is a tree: outcome, criteria, tests.
2. **Each criterion has a subject:** a short label for the behaviour it fixes, such as "robot turn timing", "player panel visibility" or "words on screen". Subjects come from the product's own list, which the product owner extends only when no subject fits. They are compared exactly, by code.
3. **When a new outcome comes in, every new criterion that shares a subject with a live one is a pair to decide.** For each pair, the product owner says one of:
   - **refines:** both hold, and the new one adds to the old;
   - **replaces:** the new one changes the old;
   - **unrelated:** the subject was too broad.

   Only "replaces" goes to the owner, as one question naming both criteria. The owner's yes records a "replaces" link, and the old criterion stops counting toward proof.
4. **A replaced criterion's tests may change without further approval.** They are tests the owner's outcome now contradicts, which is a rule ADR-0041 allows. A test whose every criterion is replaced is retired.
5. **The tree shows gaps by code:** a criterion with no test, and a test with no criterion. They are listed with the product's status.
6. **ADRs get the same treatment for the solution space.** Each ADR names the decision it fixes. Two current ADRs that fix the same decision are an overlap, and one must replace the other (AGENTS.md, "Changes to decisions"). Code lists such overlaps.

## Alternatives

- **Keep criteria as text and rely on the reviewer.** That is today. The criteria reviewer reads one outcome at a time and missed every contradiction above. Rejected.
- **Find overlaps by similarity of wording.** Rejected under "exact before similar": "the bot immediately responds" and "the robot's turn lasts about one second" share few words and the same subject.
- **Ask the owner about every overlapping pair.** Most overlaps are refinements: the winning line in J-5 and J-26, or X against O in J-2, J-11 and J-18. Only replacements contradict a decision. Rejected.

## Consequences

- New jobs under PRD-001: criteria nodes and subjects in the product graph; the overlap check when an outcome is proposed; "replaces" links and their effect on proof and tests; the gap list; the ADR overlap list. Tests first, then code, as usual.
- Tic Tac Toe's existing criteria get subjects, and the four settled contradictions get their "replaces" links, from the mapping of 2026-12-23. The owner has already decided all four.
- The owner is asked only when a new outcome replaces an earlier criterion, once per pair.

## Criteria

The rules of this decision that code checks, each with the tests that prove it (ADR-0045 point 6, J-143).

- ADR-0042-C1 Criteria are graph nodes with a subject, and tests prove criteria [test: tests/J-126/criteria-nodes.test.ts "each criterion is a node of the product graph, with its job and subject"]
- ADR-0042-C2 A new outcome names what it replaces; only a replacement reaches the owner [test: tests/J-127/replacements.test.ts "a pending replacement holds its job off the frontier until the owner's yes"]
- ADR-0042-C3 The graph lists its gaps and overlaps [test: tests/J-128/gaps-and-overlaps.test.ts "criteria with no test, and tests with no criterion, are listed"]
- ADR-0042-C4 Every same-subject pair is decided, by code [test: tests/J-129/undecided-pairs.test.ts "the product owner sees the live subjects, and a proposal that leaves a pair undecided is refused"]
- ADR-0042-C5 A proposal refused for an undecided pair gets one more answer [test: tests/J-131/pair-retry.test.ts "an undecided pair, then a named one: accepted after two answers, and the second prompt shows the refusal"]
- ADR-0042-C6 The tree is walked from an outcome's lines to evidence: criteria serve lines, tests prove criteria [test: tests/J-133/tree.test.ts "a criterion names the outcome lines it serves, and a test names the criteria it proves"]
- ADR-0042-C7 A criterion is green only when every test naming it is green; outcome lines are graded [test: tests/J-134/colours.test.ts "a criterion is green only when every test naming it is green, and a failure turns only its own criteria red"]
- ADR-0042-C8 Criteria belong to their source, and jobs name the criteria they pursue [test: tests/J-135/source-criteria.test.ts "a new-shape PRD lists its criteria once, and its jobs name the criteria they pursue"]
