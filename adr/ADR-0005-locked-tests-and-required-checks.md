# ADR-0005: Tests are locked by path; required checks for version 1

Status: Accepted by the owner, 2026-12-12.

Fixes: which tests are locked and which checks are required
Binds: products

Kit lineage: [SPEC §6 (V1 to V5)](https://github.com/tjgionet/machines-that-learn/blob/main/kit/SPEC.md), [PRD-000](../prd/PRD-000-kit-lineage.md).

## Context

The kit requires tests to be written from the PRD before implementation, and that the implementation cannot change them (V2). A hollow implementation, such as one that returns a hardcoded value, must fail the gate (V3).

## Decision

1. For each job, tests are written first, by a testing intent. The gate accepts them only after the reviewer has checked them for missing behaviors (E1). No person approves them. From then on they are locked. They reach `main` as [ADR-0054](ADR-0054-independent-work-runs-at-the-same-time-and-merges-one-at-a-time.md) says.
2. Protected paths are tests, enterprise requirements, workflows, verification config, and state. An implementation patch touching any of them is refused.
3. Required check types for version 1: at least one integration or end-to-end test against real dependencies, static analysis, strict type checking, and review. Stub scanning, coverage, and mutation are advisory (PRD-001).
4. A canary ships with the factory: a stub that returns a hardcoded value for a job with real tests. The gate must refuse it, and the canary runs on every change to the gate (V3).

## Consequences

- Changing a test after it is locked takes a new testing intent and the owner's approval, which is slower by design. Since [ADR-0041](ADR-0041-a-test-changes-only-under-a-rule-the-gate-checks.md), a test changes under a rule the gate checks; only what no rule allows waits for the owner.
- Tests must assert effects, such as stored data or a returned value, not signals that usually come with success (kit SPEC section 6). The reviewer checks this before tests are locked.

## Criteria

The rules of this decision that code checks, each with the tests that prove it (ADR-0045 point 6, J-143).

- ADR-0005-C1 Validators record evidence; reports are not evidence [test: tests/J-202/evidence.test.ts "a worker's report alone records no evidence"]
- ADR-0005-C2 Tests are locked by path [test: tests/J-203/locked-paths.test.ts "deleting a locked test is refused"]
- ADR-0005-C3 A hollow implementation fails the gate [test: tests/J-204/canary.test.ts "the canary's hollow implementation gets past the lock, and is not proven and not merged"]
- ADR-0005-C4 Reviewer checks criteria for what they leave out [test: tests/J-103/challenges.test.ts "a recorded challenge is an open finding that challenges its job, and keeps the job off the frontier"]

## On products

What the gate checks on every product's main (ADR-0045 point 5, J-165).

- ADR-0005-K1 The gate locks a product's tests by path and runs its required checks before it merges; what is on main cannot show how it was merged.
