# ADR-0004: Workers return patches; only the gate writes

Status: Accepted by the owner, 2026-12-12.

## Context

The kit says credentials that can merge to main or change gates are held only by the merge gate, never by a worker (H3), and that an LLM is never the only thing between work and the main branch (V6). GitHub's workflow token cannot be limited to one branch, so a worker job that can push can push anywhere.

## Decision

1. A worker runs in a job with read-only repository access and the model credential. It checks out the job's branch, does its work, and uploads a patch as an artifact. It holds no token that can write.
2. The gate runs in a separate job with write access and no model credential, and runs no model. It:
    1. refuses the patch if it touches any path the worker's role may not change (`AGENTS.md` table), or is a rename, deletion of a protected file, mode change, symlink, or binary;
    2. refuses it if it changes a dependency manifest or lockfile without passing the dependency check (ADR-0009);
    3. applies it to the job's branch, runs every required check, and records evidence in `state/`;
    4. runs the proof query and merges the branch to `main` only if the job is proven.
3. The reviewer runs like a worker: read-only, model credential, returns a structured verdict. A challenge blocks proof; an approval proves nothing by itself.

## Consequences

- No agent can merge, change tests, or change CI, whatever it is told, because it holds nothing that can.
- This is the review and publish split machines-that-learn uses for its own maintenance, applied to every role.
