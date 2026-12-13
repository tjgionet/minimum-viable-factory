# ADR-0010: Enterprise requirements live in one owned folder and attach to every job

Status: Superseded by [ADR-0016](ADR-0016-enterprise-requirements-v1-three.md), 2026-12-13. Accepted by the owner 2026-12-12; the only change is a third requirement.

## Context

Security and other enterprise-wide requirements must reach every job as checks that must pass, without each product's requirements restating them (E14). The owner's teams have this gap today: shared security requirements are not merged into feature requirements.

## Decision

1. Enterprise requirements live in `enterprise/`, one folder per requirement: a short statement, an owner, a scope, and its own locked tests. Version 1 supports one scope: every job.
2. Code attaches every requirement to every job (`inherits`). The product owner agent cannot remove one; `enterprise/` is a protected path.
3. The proof query includes them: a job is not proven while any inherited requirement lacks a passing enforcing test, unless a waiver for that job and requirement is recorded with an owner, a reason, and an expiry date.
4. Version 1 ships with two requirements, so the mechanism is exercised from the start: no secrets committed (a secret scanner over the diff), and dependencies verified (ADR-0009).

## Consequences

- A security team can add a requirement once and see it reach every job, including jobs already proven, which become unproven until they pass it.
