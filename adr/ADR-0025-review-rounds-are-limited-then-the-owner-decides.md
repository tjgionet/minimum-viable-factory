# ADR-0025: The reviewer reviews only untested jobs, for at most two rounds; then the owner decides

Status: Accepted by the owner, 2026-12-19.

Fixes: how many review rounds a job gets

Kit lineage: [SPEC E1](https://github.com/tjgionet/machines-that-learn/blob/main/kit/SPEC.md), [PRD-001 J-103](../prd/PRD-001-outcome-to-proven-software.md), [ADR-0005](ADR-0005-locked-tests-and-required-checks.md), [ADR-0022](ADR-0022-each-product-has-its-own-repository.md).

## Context

J-103: before tests are written, the reviewer reads each new job's criteria and records what they leave out as challenges. A challenged job is not dispatched until the product owner resolves the challenge by revising the criteria, or the owner dismisses it with a reason.

The first live use, on Tic Tac Toe (2026-12-19), showed two problems:

- **The reviewer never runs out of gaps.** Each round accepted the previous revision and raised finer ones. J-2 was revised three times and challenged after each: first the size of the marks, then touch delay, then screen-reader markup. Each challenge was fair, but J-2 was never dispatched.
- **The reviewer challenged a proven job.** It challenged J-1 after J-1's tests were locked and proven. An open challenge makes a job unproven, and a locked job cannot be revised, so J-1, and every job that requires it, was stuck until the owner dismissed the challenge.

## Decision

1. **The reviewer reviews only jobs whose tests are not written yet.** A job with tests on its product's main, or with evidence, is not reviewed again; this is the kit's "before tests are written". Gaps found later become new jobs or new outcomes.
2. **Two rounds per job.** A round is one review, then, if the job is challenged, one revision by the product owner. After a job's second review, the challenges still open on it are not sent back automatically. They wait for the owner.
3. **Then the owner decides, for each one.** The owner either dismisses it with a reason, recorded in the product's records, or sends it back for one more round. Nothing dismisses a challenge for the owner, and a challenge waiting for the owner keeps its job off the frontier.
4. **Rounds are counted from the records.** Each review that the gate records is a round for each job it read. The count is never kept anywhere else.

## Alternatives

- **No limit.** Faithful to the reviewer, but no job is ever built. Rejected.
- **Dismiss automatically after N rounds.** Rejected: only the owner dismisses (J-103).
- **The reviewer raises only important gaps.** That would leave the decision to a model's judgement. Rejected: the owner decides what is out of scope.

## Consequences

- The reviewer and the product owner's revision skip jobs that already have tests or evidence, and code counts rounds per job from the product's records.
- The console, or the Product records workflow, shows the owner which challenges are waiting for a decision.

## Criteria

The rules of this decision that code checks, each with the tests that prove it (ADR-0045 point 6, J-143).

- ADR-0025-C1 A design reviewer reads a proven UI job's screenshots [test: tests/J-109/design-run.test.ts "reviews each proven job with its own screenshots, one call each, and skips one with none"]
