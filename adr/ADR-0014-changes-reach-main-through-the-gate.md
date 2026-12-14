# ADR-0014: Changes reach main through the gate, with no human approval step

Status: Accepted by the owner, 2026-12-14. Narrows ADR-0013: the `pusher` function opens pull requests only, and does not start factory runs.

Kit lineage: [SPEC §10 (V6)](https://github.com/tjgionet/machines-that-learn/blob/main/kit/SPEC.md), [PRD-000](../prd/PRD-000-kit-lineage.md).

## Context

The kit's rule is that code decides and LLMs propose (V6), and that a model is never the only thing between work and the repository. The owner's decision is that a change the gate has passed merges without a person merging it or approving it first (ADR-0004).

## Decision

1. The owner's part is to submit a proposal in the conversation, and to read what happened afterward. Submitting is not approving the content: the gate decides it.
2. Deterministic code (the `pusher` function) turns a submitted proposal or an agent's change into a branch and a pull request. It runs no model and holds no merge right. It refuses content that does not match what was submitted: a draft whose hash changed is refused, and so is a file outside the paths the role may change.
3. The gate merges what it has proven (ADR-0004). No person approves between a gate pass and the merge.
4. The console holds no credential that can start a run. The Run button opens GitHub's own Run page, where the owner starts the factory workflow (ADR-0013).

## Consequences

- A submitted proposal reaches `main` once the gate passes, with no second step. The owner's control is what they submit, and the gate's checks, which are tested (ADR-0005).
- Criteria the gate cannot check are not reviewed by a person before merge. This departs from the kit's human role (SPEC §1) and is recorded here as the owner's decision.
