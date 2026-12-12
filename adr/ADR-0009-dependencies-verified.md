# ADR-0009: Dependencies are verified by code before merge

Status: Accepted by the owner, 2026-12-12, with TypeScript and npm as the first ecosystem.

## Context

Models sometimes name packages that do not exist, and attackers register those names (H4).

## Decision

1. A worker that needs a dependency writes a dependency request in its patch: name, exact version, and why. It does not edit the lockfile.
2. The gate checks, in code: the package exists in its registry under exactly that name, is not a near-miss of a popular name, its requested version is older than 30 days, has a license on the allowlist, and has no known critical vulnerability. Then it pins the exact version in `package.json` and `package-lock.json` itself.
3. Packages are installed with lifecycle scripts disabled (`npm ci --ignore-scripts`). A package that needs an install script to work is refused unless the owner allows it by name in the policy file, which is a protected path. Install scripts are the usual way a malicious npm package runs code.
4. Every check is recorded in `state/`, and an unverified dependency blocks the merge.
5. Version 1 supports one ecosystem: TypeScript on Node.js, with packages from npm. Others are added by a new ADR.

## Consequences

- The factory builds TypeScript projects first, chosen by the owner. That is a constraint on version 1, recorded in PRD-001.
- Transitive dependencies are pinned by the lockfile and checked for known critical vulnerabilities; the name and age checks apply to the packages a worker asks for directly.
