# ADR-0016: Enterprise requirements attach to every job; version 1 ships three, including source-and-identity access

Status: Accepted by the owner, 2026-12-13. Supersedes ADR-0010.

This restates ADR-0010 with one change: a third requirement, set by the owner, that infrastructure and AI access are reachable only from their intended source and usable only by their intended identity. Everything else in ADR-0010 stands as accepted.

## Context

Security and other enterprise-wide requirements must reach every job as checks that must pass, without each product restating them (E14). Shared security requirements are not merged into feature requirements today.

## Decision

1. Enterprise requirements live in `enterprise/`, one folder per requirement, each with a statement, an owner, a scope, and its own locked tests. Version 1 has one scope: every job.
2. Code attaches every requirement to every job. The product owner agent cannot remove one.
3. A job is not proven while any inherited requirement lacks a passing enforcing test, unless a waiver for that job and requirement is recorded with an owner, a reason, and an expiry date (PRD-006, J-602).
4. Version 1 ships three requirements, so the mechanism is exercised from the start:
    1. **ER-001 No secrets committed.**
    2. **ER-002 Dependencies verified:** ADR-0009.
    3. **ER-003 Reachable only from the intended source, by the intended identity:** infrastructure a job defines, and access to any AI model, can be reached only from the source and identity it is meant for.
5. ER-003 checks infrastructure defined as CloudFormation templates, the form the factory uses (ADR-0019). It fails closed on infrastructure in any other form until a new ADR adds a check for it. Its checks are part of the requirement's statement and tests (PRD-006, J-603), not this record.

## Consequences

- A security team can add a requirement once and see it reach every job, including jobs already proven, which become unproven until they pass it.
