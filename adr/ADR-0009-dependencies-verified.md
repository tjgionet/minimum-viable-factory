# ADR-0009: Dependencies are verified by code before merge

Status: Accepted by the owner, 2026-12-12, with TypeScript and npm as the first ecosystem.

Fixes: how dependencies are verified
Binds: products

Kit lineage: [SPEC §9 (H4)](https://github.com/tjgionet/machines-that-learn/blob/main/kit/SPEC.md).

## Context

Models sometimes name packages that do not exist, and attackers register those names (H4).

## Decision

1. A worker that needs a dependency writes a dependency request in its patch: name, exact version, and why. It does not edit the lockfile.
2. The gate verifies the request in code: the package exists under exactly that name, is not a near-miss of a popular name, is old enough, is licensed for use, and has no known critical vulnerability. Thresholds live in the policy file. If the request passes, the gate pins the exact version itself.
3. Packages are installed with lifecycle scripts disabled. A package that needs an install script is refused unless the owner allows it by name in the protected policy file. Install scripts are the usual way a malicious npm package runs code.
4. Every check is recorded, and an unverified dependency blocks the merge.
5. Version 1 supports one ecosystem: TypeScript on Node.js, with packages from npm. Others need a new ADR.

## Consequences

- The factory builds TypeScript projects first, chosen by the owner. That is a constraint on version 1, recorded in PRD-001.
- Transitive dependencies are pinned by the lockfile and checked for known critical vulnerabilities; the name and age checks apply to the packages a worker asks for directly.

## Criteria

The rules of this decision that code checks, each with the tests that prove it (ADR-0045 point 6, J-143).

- ADR-0009-C1 Dependencies verified before merge [test: tests/J-305/dependencies.test.ts "a valid request is pinned exactly by the gate and recorded with every check"]

## On products

What the gate checks on every product's main (ADR-0045 point 5, J-165).

- ADR-0009-C2 Every dependency has an exact version, and the lockfile holds it from the npm registry with its integrity [check: dependencies-pinned]
- ADR-0009-C3 Every package the product names passes the checks of point 2, and none it installs has a known critical vulnerability, as npm says now [check: packages-verified]
