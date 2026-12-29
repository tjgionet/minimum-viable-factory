# ADR-0025: The reviewer reviews only untested jobs, for at most two rounds; then the product owner settles what is open

Status: Accepted by the owner when they merge it.

Fixes: how many review rounds a job gets, and who settles what the last one raises

Kit lineage: [SPEC E1](https://github.com/tjgionet/machines-that-learn/blob/main/kit/SPEC.md), [PRD-001 J-103](../prd/PRD-001-outcome-to-proven-software.md), [ADR-0005](ADR-0005-locked-tests-and-required-checks.md), [ADR-0022](ADR-0022-each-product-has-its-own-repository.md).

## Context

J-103: before tests are written, the reviewer reads each new job's criteria and records what they leave out as challenges. A challenged job is not dispatched until the product owner resolves the challenge by revising the criteria, or the owner dismisses it with a reason.

The first live use, on Tic Tac Toe (2026-12-19), showed two problems:

- **The reviewer never runs out of gaps.** Each round accepted the previous revision and raised finer ones. J-2 was revised three times and challenged after each: first the size of the marks, then touch delay, then screen-reader markup. Each challenge was fair, but J-2 was never dispatched.
- **The reviewer challenged a proven job.** It challenged J-1 after J-1's tests were locked and proven. An open challenge makes a job unproven, and a locked job cannot be revised, so J-1, and every job that requires it, was stuck until the owner dismissed the challenge.

- **What the last review raised was rarely the owner's to decide.** Pong v3 (2026-12-29): the owner had answered eleven challenges, and one more review raised nine. Four said that a new rule contradicts old ones the plan already named as replaced, two asked for what other criteria covered, and three were gaps in the plan's wording. The owner: "I shouldn't need to answer on the fireworks. The visibility requirement was clear in my first description."

## Decision

1. **The reviewer reviews only jobs whose tests are not written yet.** A job with tests on its product's main, or with evidence, is not reviewed again; this is the kit's "before tests are written". Gaps found later become new jobs or new outcomes.
2. **Two rounds per job.** A round is one review, then, if the job is challenged, one revision by the product owner. A job the owner sent back gets one more review.
3. **After a job's last review, the product owner's last revision settles each challenge open on it,** and nothing reviews the job again. For each one it changes the criteria, keeps them with a reason, or leaves it to the owner. The answers are in the product's records. Code checks that none is left out, that what is called changed did change, and that a challenge naming an enterprise requirement or an ADR is never simply kept.
4. **Only a decision reaches the owner:** where the outcome says two things that cannot both be true, or leaves open a choice people would notice. What the outcome makes clear is never asked again. The owner dismisses it with a reason, or sends the job back. Until then the job is not built. If two last revisions settle nothing, the challenges wait for the owner too.
5. **Rounds are counted from the records.** Each review that the gate records is a round for each job it read. The count is never kept anywhere else.

## Alternatives

- **No limit.** Faithful to the reviewer, but no job is ever built. Rejected.
- **Dismiss automatically after N rounds.** Rejected: a fair gap would be built in. Settling reads each one and gives a reason.
- **Everything left waits for the owner.** Rejected: it asks the owner what the outcome already says, and holds the build until they answer.
- **The reviewer raises only important gaps.** Rejected: the product owner knows the plan and can mend it; the reviewer can only object.

## Consequences

- The reviewer and the product owner's revision skip jobs that already have tests or evidence, and code counts rounds per job from the product's records.
- The console, or the Product records workflow, shows the owner which challenges are waiting for a decision.

- A model decides that a challenge needs no change, where the owner did before. Its reason is recorded and shown in the run's summary, the job's tests still have to pass, and a mandate is never set aside this way.

## Criteria
- ADR-0025-C2 The reviewer reviews a job for at most two rounds [test: tests/J-103/rounds.test.ts "the limit is two rounds"]
- ADR-0025-C3 The product owner's last revision settles what a job's last review raised, and only a decision reaches the owner [test: tests/J-236/last-revision.test.ts "settled challenges close with their reasons, and only one left to the owner is asked, with what is to be decided"]

The rules of this decision that code checks, each with the tests that prove it (ADR-0045 point 6, J-143).

