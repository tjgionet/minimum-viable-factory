# ADR-0049: What waits for the owner is listed and answered in the console

Status: Proposed. Merging this is the owner's acceptance.

Fixes: where the factory's questions reach the owner, and how an answer takes effect

Kit lineage: [SPEC section 8 (E13)](https://github.com/tjgionet/machines-that-learn/blob/main/kit/SPEC.md), [ADR-0014](ADR-0014-changes-reach-main-through-the-gate.md), [ADR-0021](ADR-0021-one-front-door-for-the-product-owner-interface.md).

## Context

The owner (2026-12-26) wants the console as "my mailbox for when human questions arise", first of all mandate conflicts and budget approvals. Today a mandate conflict only turns a project's `proof` red, a waiver is a file edited by hand, and other questions arrive in chat. The kit asks that people get the decisions only they can make, each with its evidence (E13).

## Decision

1. **One list, for every project.** Everything that waits for the owner is in it: a mandate a project does not meet, a budget that is reached, and a job that waits for the owner. Code computes the list from the records and the repositories. No model adds, removes or ranks an entry.
2. **Each entry can be decided where it stands.** It shows the project, the evidence, what is blocked, and the answers allowed.
3. **An answer is the owner's act.** It takes effect only from a signed-in owner's request that names the entry and the exact change shown. If the entry has changed since, the answer is refused.
4. **An answer goes the way an approved outcome does.** The function that runs no model opens the pull request, and the gate merges it (ADR-0014, ADR-0021). The chat's model cannot answer an entry.
5. **An answer changes one thing.** It waives one mandate for one project until a date (ADR-0016), approves one amount for one project (ADR-0048), or sends one job back. Changing an outcome goes through the chat and its own approval.
6. **The owner is told once** when an entry appears, by email, with a link to the console and nothing secret.

## Alternatives

- **GitHub issues.** The factory never reads instructions from issues (J-101), so an answer there could not take effect.
- **Answers by email.** An email does not prove who sent it. Rejected.

## Consequences

- The console's address can now change waivers and budgets through a pull request, where before it could only add outcomes. Points 3 to 5 limit that.
- Starting a run stays on GitHub's own page (ADR-0014 point 4).

## Concepts

Guidance until its rules are written as criteria with tests (ADR-0045 point 6, J-143).

- ADR-0049-K1 What waits for the owner is in one list, and only the owner's own answer takes effect
