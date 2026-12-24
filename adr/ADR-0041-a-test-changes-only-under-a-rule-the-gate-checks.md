# ADR-0041: A test changes only under a rule the gate checks; the owner approves outcomes, not test edits

Status: Accepted by the owner, 2026-12-23.

Fixes: when a test may change
Binds: products

Kit lineage: [SPEC V2 (the code judged cannot change its judge), V6 (no model approval stands alone), section 6 ("tests change only through a testing intent")](https://github.com/tjgionet/machines-that-learn/blob/main/kit/SPEC.md), [ADR-0005](ADR-0005-locked-tests-and-required-checks.md), [ADR-0039](ADR-0039-a-jobs-new-tests-must-fail-before-its-code.md), [ADR-0040](ADR-0040-planning-agents-see-the-locked-tests-they-could-conflict-with.md). Replaces ADR-0028.

## Context

ADR-0028 lets a locked test change only in a tests pull request that the owner approves, one change at a time. It was the safe interim. In practice, the owner's approval became the factory's slowest step, and it added no judgment that code could not supply.

- **In v4 to v6 of Tic Tac Toe (2026-12-21 to 23), the owner approved about a dozen locked-test changes.** Every one could have been checked by code:
  - the robot's slower turn that the owner had already approved in the v5 outcome (tictactoe #125, #130, #136);
  - a test that did not compile on its own (#140);
  - the factory's own test, which contradicted older locked tests (#329).
- **Each approval waited for the owner to be at his computer.** Builds waited with it, and one wrong start cost a build attempt.
- **The kit's requirement is not a person per change.** It is that the code being judged cannot change its judge (V2), and that tests change only through a testing intent (section 6). A rule that code enforces meets both. Since ADR-0040, the owner's approval of an outcome can already name the locked tests that outcome changes.

## Decision

1. **The implementer never changes a test.** The gate refuses any implementation patch that touches `tests/`, as ADR-0005 says.
2. **A test changes only in a tests pull request, and only under one of these rules, each checked by the gate in code:**
   - **Named by the owner's outcome.** An outcome the owner approved, or the PRD the gate merged for it, names the locked test file, and the test, as changing. The ADR-0040 line "Owner: change locked test <path> "<test name>"" is that naming. The change touches only the named files.
   - **The job's own tests, before they prove anything.** The tests belong to the job being built, the job is not proven, and no passing evidence of the job has been recorded.
   - **Shown broken by code**, either of:
     - the file fails the product's type check because of an error in the file itself, not because a module it imports does not exist yet;
     - the records hold, at one commit, both a passing and a failing run of the same test (it is flaky).
3. **Every test change also passes these checks, whatever its rule:**
   - The pull request changes only test files.
   - No test file is deleted, and no named test is removed, skipped or marked to fail. For each file, the names of its tests before the change are all still there after it.
   - For an unproven job, its tests still fail before its code (ADR-0039).
   - For a test that changes under an outcome, or because it was broken, the product's checks pass on the pull request with the product's code as it is, unless the outcome says the code changes too.
4. **The owner stays in the loop only where no rule applies.** A test file that would be deleted, a test that would be removed, or a change that no rule allows is refused and waits for the owner, as an escalation. The owner can still change any test by hand, as a person may change anything.
5. **Each change is recorded with its rule and the rule's evidence:** the outcome and the line that names the test, or the type-check output, or the two runs. A later evaluation can then see why every test changed.

## Where this departs from the kit

It does not. Section 6's "testing intent" is the tests pull request. The scope and the reasons it may have are what code checks here, instead of a person. V2 holds, since the implementer still cannot touch tests. V6 holds, since no model approves a change: a rule checked by code does.

## Alternatives

- **Keep the owner's approval for every change (ADR-0028).** This is safe, but slow, and it adds nothing code cannot check. Rejected.
- **Let the test writer change any test, with a model reviewing the change.** That is a model's approval standing alone (V6). Rejected.
- **Never change a locked test; add a new file every time.** It cannot fix a test that is wrong, or one an approved outcome contradicts. Kept as the preferred way where it works: a new test file needs no rule.

## Consequences

- ADR-0028 is deleted, and links to it point here. AGENTS.md's section on changing a locked test says this ADR's rule, by link.
- A new job under PRD-001 builds the gate's checks: tests first, then code. Until it is proven, ADR-0028's practice continues: the owner approves each change.
- The owner approves outcomes and PRDs, which already list the locked tests they change. Test edits that follow from them need no further approval.
- Each test change records its rule and evidence, so an unexpected rise in test changes shows up in the records.

## Criteria

The rules of this decision that code checks, each with the tests that prove it (ADR-0045 point 6, J-143).

- ADR-0041-C1 A test changes only under a rule the gate checks [test: tests/J-125/test-change-rules.test.ts "whatever the rule: only tests, no test lost or skipped, no file removed; a new file needs no rule"]
- ADR-0041-C2 A new outcome names what it replaces; only a replacement reaches the owner [test: tests/J-127/replacements.test.ts "a pending replacement holds its job off the frontier until the owner's yes"]
- ADR-0041-C3 The tree is walked from an outcome's lines to evidence: criteria serve lines, tests prove criteria [test: tests/J-133/tree.test.ts "a criterion names the outcome lines it serves, and a test names the criteria it proves"]
- ADR-0041-C4 Nothing records whether a job is proven [test: tests/J-148/no-job-proof.test.ts "the frontier holds jobs not yet delivered, and delivered jobs whose work no longer holds"]
