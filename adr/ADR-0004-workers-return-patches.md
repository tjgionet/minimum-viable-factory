# ADR-0004: Workers return patches; only the gate writes

Status: Accepted by the owner, 2026-12-12.

Kit lineage: [SPEC §9 (H3), §10 (V6)](https://github.com/tjgionet/machines-that-learn/blob/main/kit/SPEC.md), [PRD-000](../prd/PRD-000-kit-lineage.md).

## Context

The kit says credentials that can merge to main or change gates are held only by the merge gate, never by a worker (H3), and that an LLM is never the only thing between work and the main branch (V6). GitHub's workflow token cannot be limited to one branch, so a worker job that can push can push anywhere.

## Decision

1. A worker runs with read-only repository access and the model credential. It returns its work as a patch and holds no token that can write.
2. The gate runs in a separate job with write access and no model credential. It runs no model. It refuses any patch that touches a path the worker's role may not change, or that changes a dependency without passing ADR-0009. Otherwise it applies the patch, runs every required check, records evidence, and merges to `main` only if the job is proven.
3. The reviewer runs like a worker: read-only, with the model credential, returning a structured verdict. A challenge blocks proof; an approval proves nothing by itself.

## Consequences

- No agent can merge, change tests, or change CI, whatever it is told, because it holds nothing that can.
- This is the review and publish split machines-that-learn uses for its own maintenance, applied to every role.
