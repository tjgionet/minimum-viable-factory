# ADR-0009: Dependencies are verified by code before merge

Status: Proposed.

## Context

Models sometimes name packages that do not exist, and attackers register those names (H4).

## Decision

1. A worker that needs a dependency writes a dependency request in its patch: name, exact version, and why. It does not edit the lockfile.
2. The gate checks, in code: the package exists in its registry under exactly that name, is not a near-miss of a popular name, is older than 30 days, has a license on the allowlist, and has no known critical vulnerability. Then it pins it in the lockfile itself.
3. Every check is recorded in `state/`, and an unverified dependency blocks the merge.
4. Version 1 supports one ecosystem: Python packages from PyPI. Others are added by a new ADR.

## Consequences

- The factory builds Python projects first. That is a constraint on version 1, recorded in PRD-001.
