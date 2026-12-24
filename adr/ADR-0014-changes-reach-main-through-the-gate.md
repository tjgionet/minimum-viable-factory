# ADR-0014: Outcomes need the owner's approval; everything else reaches main through the gate

Status: Accepted by the owner, 2026-12-14. Narrows ADR-0021: the `pusher` function opens pull requests only, and does not start factory runs.

Fixes: what needs the owner's approval before it reaches main

Kit lineage: [SPEC §1 (Human role), §10 (V6)](https://github.com/tjgionet/machines-that-learn/blob/main/kit/SPEC.md), [PRD-000](../prd/PRD-000-kit-lineage.md).

## Context

The kit's rule is that code decides and LLMs propose (V6). The kit gives the human the role of owning architecture decisions and verifying criteria no code can check (SPEC §1). An outcome is what the whole factory delivers against, so the owner decides it. Everything derived from an approved outcome, including PRD proposals, jobs, tests, and code, is checked by the gate alone.

## Decision

1. **Outcomes are approved by the owner.** An outcome file reaches the repository only after the owner approves its exact content in the console. Approval sends the draft ID and a hash of the content the owner saw.
2. **Everything else needs no approval.** PRD proposals from the product owner chat, jobs, tests, and code reach `main` when the gate passes them (ADR-0004). A person is not asked to approve them.
3. **Deterministic code (the `pusher` function) opens the pull request.** It runs no model and holds no merge right. It refuses content whose hash no longer matches what the owner approved, or a file outside the paths the request may change.
4. **The Run button opens GitHub's own Run page.** The console holds no credential that can start a run (ADR-0021).

## Consequences

- The owner's control is what they approve as an outcome, and what they ask for. Everything after that is decided by the gate's checks, which are tested (ADR-0005).
- Acceptance criteria that the product owner agent writes are not reviewed by a person before merge. This departs from the kit's human role, which verifies criteria no code can check (SPEC §1). The owner accepted that departure on 2026-12-14, with outcomes still reviewed by them.

## Criteria

The rules of this decision that code checks, each with the tests that prove it (ADR-0045 point 6, J-143).

- ADR-0014-C1 The console stack exists; each function holds only what it needs [test: tests/J-700/console-stack.test.ts "neither role has managed policies, a permissions boundary to widen, wildcard actions, or a wildcard resource"]
- ADR-0014-C2 Approving an outcome opens a pull request; the gate merges it [test: tests/J-703/gate-merge.test.ts "an approved outcome's pull request, with its checks passed, is merged"]
- ADR-0014-C3 Run links to GitHub's own Run page [test: tests/J-704/run-link.test.ts "the Run link points to this repository's factory workflow page in GitHub"]
