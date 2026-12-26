# ADR-0016: Enterprise requirements are checked on every product; version 1 ships three, including source-and-identity access

Status: Accepted by the owner, 2026-12-13.

Fixes: how enterprise requirements reach products

Kit lineage: [SPEC, Enterprise requirements (E14)](https://github.com/tjgionet/machines-that-learn/blob/main/kit/SPEC.md), [PRD-000](../prd/PRD-000-kit-lineage.md).

## Context

Security and other enterprise-wide requirements must reach every product as checks that must pass, without each product restating them (E14). Shared security requirements are not merged into feature requirements today.

## Decision

1. Enterprise requirements live in `enterprise/`, one folder per requirement, each with a statement, an owner, a scope, and its own locked tests. Version 1 has one scope: every product, written `every-job`.
2. Code checks every in-force requirement on every product's main. The product owner agent cannot remove one.
3. Nothing holds another (the owner, 2026-12-24). Each requirement is proven through its own criteria and reported once, as itself; an unmet one turns the product's `proof` red and leaves every job and product criterion as it was. The requirement's owner may waive it for one product, with a reason and an expiry date.
4. Version 1 ships three requirements, so the mechanism is exercised from the start:
    1. **ER-001 No secrets committed.**
    2. **ER-002 Dependencies verified:** ADR-0009.
    3. **ER-003 Reachable only from the intended source, by the intended identity:** infrastructure a job defines, and access to any AI model, can be reached only from the source and identity it is meant for.
5. ER-003 checks infrastructure defined as CloudFormation templates, the form the factory uses. It fails closed on infrastructure in any other form until a new ADR adds a check for it. Its checks are part of the requirement's statement and tests (PRD-006, J-603), not this record.

## Consequences

- A security team can add a requirement once and see it reach every product, including those already delivered, whose `proof` turns red until they meet it.

## Criteria
- ADR-0016-C4 Each in-force requirement is loaded with its owner and statement [test: tests/J-601/attach.test.ts "each in-force requirement is loaded as an enterprise requirement node with its owner and statement"]
- ADR-0016-C5 A requirement is reported as itself, holding no job or criterion back [test: tests/J-161/nothing-holds.test.ts "an unmet mandate is its own red item, and holds no product criterion back"]
- ADR-0016-C6 Three requirements ship with version 1 [test: tests/J-603/requirements.test.ts "ER-001, ER-002 and ER-003 are in force in enterprise/, each with an owner, a statement, and its own tests"]

The rules of this decision that code checks, each with the tests that prove it (ADR-0045 point 6, J-143).

