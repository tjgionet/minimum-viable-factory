# ADR-0016: Enterprise requirements attach to every job; version 1 ships three, including source-and-identity access

Status: Accepted by the owner, 2026-12-13.

Fixes: how enterprise requirements reach jobs

Kit lineage: [SPEC, Enterprise requirements (E14)](https://github.com/tjgionet/machines-that-learn/blob/main/kit/SPEC.md), [PRD-000](../prd/PRD-000-kit-lineage.md).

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
5. ER-003 checks infrastructure defined as CloudFormation templates, the form the factory uses. It fails closed on infrastructure in any other form until a new ADR adds a check for it. Its checks are part of the requirement's statement and tests (PRD-006, J-603), not this record.

## Consequences

- A security team can add a requirement once and see it reach every job, including jobs already proven, which become unproven until they pass it.

## Criteria

The rules of this decision that code checks, each with the tests that prove it (ADR-0045 point 6, J-143).

- ADR-0016-C1 Requirements attach to every job by code [test: tests/J-601/attach.test.ts "adding a job adds an inherits edge to every requirement"]
- ADR-0016-C2 Inherited requirements are part of proof [test: tests/J-602/inherited-proof.test.ts "a job passing its own tests but not an inherited requirement is unproven; a current waiver proves it; its expiry unproves it"]
- ADR-0016-C3 Three requirements ship with version 1 [test: tests/J-603/requirements.test.ts "a job is unproven until the gate enforces its inherited requirements, and proven once all three pass"]
- ADR-0016-C4 The product owner and the criteria reviewer see the constraints a product must keep [test: tests/J-130/constraints.test.ts "with constraints the product owner's prompt has the block and its rules; without, neither"]
- ADR-0016-C5 Enterprise and architecture mandates are held on every product's main [test: tests/J-137/enterprise-mandates.test.ts "the gate runs the mandates on each product's main"]
