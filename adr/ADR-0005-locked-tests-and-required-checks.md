# ADR-0005: Tests are locked by path; required checks for version 1

Status: Accepted by the owner, 2026-12-12.

Fixes: which tests are locked and which checks are required
Binds: products

Kit lineage: [SPEC §6 (V1 to V5)](https://github.com/tjgionet/machines-that-learn/blob/main/kit/SPEC.md), [PRD-000](../prd/PRD-000-kit-lineage.md).

## Context

The kit requires tests to be written from the PRD before implementation, and that the implementation cannot change them (V2). A hollow implementation, such as one that returns a hardcoded value, must fail the gate (V3).

## Decision

1. For each job, tests are written first, by a testing intent. The gate merges them to `main` only after the reviewer has checked them for missing behaviors (E1). No person approves them. From then on they are locked.
2. Protected paths are tests, enterprise requirements, workflows, verification config, and state. An implementation patch touching any of them is refused.
3. Required check types for version 1: at least one integration or end-to-end test against real dependencies, static analysis, strict type checking, and review. Stub scanning, coverage, and mutation are advisory (PRD-001).
4. A canary ships with the factory: a stub that returns a hardcoded value for a job with real tests. The gate must refuse it, and the canary runs on every change to the gate (V3).

## Consequences

- Changing a test after it is locked takes a new testing intent and the owner's approval, which is slower by design. Since [ADR-0041](ADR-0041-a-test-changes-only-under-a-rule-the-gate-checks.md), a test changes under a rule the gate checks; only what no rule allows waits for the owner.
- Tests must assert effects, such as stored data or a returned value, not signals that usually come with success (kit SPEC section 6). The reviewer checks this before tests are locked.
