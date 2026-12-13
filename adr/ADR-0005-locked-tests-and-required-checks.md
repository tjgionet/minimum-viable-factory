# ADR-0005: Tests are locked by path; required checks for version 1

Status: Accepted by the owner, 2026-12-12.

## Context

The kit requires tests to be written from the PRD before implementation, and that the implementation cannot change them (V2). A hollow implementation, such as one that returns a hardcoded value, must fail the gate (V3).

## Decision

1. For each job, a testing intent writes its tests first, under `tests/<job-id>/`. The gate merges them to `main` only after the reviewer has checked the criteria for missing behaviors (E1) and the owner has approved the pull request. From then on they are locked.
2. Protected paths: `tests/`, `enterprise/`, `.github/`, verification config (`tsconfig.json`, the test runner's config such as `vitest.config.ts`, the linter's config such as `eslint.config.js`, and the `scripts` section of `package.json`), and `state/`. An implementation patch touching any of them is refused.
3. Required check types for a job in version 1: at least one `integration` or `e2e` test against real dependencies, `static` (the linter), `type_check` (`tsc --noEmit` in strict mode), and `review`. `stub_scan` and `coverage` are advisory; `mutation` is advisory (ADR-0001).
4. A canary job ships with the factory: a stub implementation that returns a hardcoded value for a job with real tests. The gate must refuse it. It runs on every change to the gate (V3), and on the owner's request.

## Consequences

- Changing a test after it is locked takes a new testing intent and the owner's approval, which is slower by design.
- Tests must assert effects, such as stored data or a returned value, not signals that usually come with success (kit SPEC section 6). The reviewer checks this before tests are locked.
