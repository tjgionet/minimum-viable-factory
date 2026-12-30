# ADR-0056: An operator in the factory looks into what is stuck

Status: Accepted by the owner when they merge it.

Fixes: who finds out why work stopped, and what they may do about it

Kit lineage: [SPEC sections 3, 7 and 8 (the loop, the gate, escalation)](https://github.com/tjgionet/machines-that-learn/blob/main/kit/SPEC.md); [ADR-0014](ADR-0014-changes-reach-main-through-the-gate.md), [ADR-0049](ADR-0049-the-owner-answers-in-the-console.md), [ADR-0051](ADR-0051-a-projects-budget-is-its-only-limit-in-dollars.md), [ADR-0052](ADR-0052-a-fault-leads-to-follow-up-work-and-a-search-for-more-like-it.md), [ADR-0053](ADR-0053-an-approved-outcome-starts-its-own-runs.md).

## Context

When a job runs out of tries, a run is refused, or a plan and its review do not agree, the factory stops and tells the owner that it did. Finding out why, and what to do, has been done by an agent in a chat session on the owner's computer. Nothing moves until the owner opens one. The owner (2026-12-29) asked for that role to run where it "doesn't depend on my entering a Claude chat session".

That session has the owner's own access: it can merge, change records, and deploy. An agent that starts by itself must not.

## Decision

1. **The factory has an operator, an agent that starts when work is stuck.** It reads the run, the records and the code, finds the cause, and prepares what would mend it. It starts for a new cause, not again for one it has already reported.
2. **It proposes, and never approves.** Its changes are pull requests that pass the same gate as any other. It cannot merge, dismiss a challenge, change a budget, accept a decision, or start a build. Nothing it writes counts as the owner's yes.
3. **The owner gets one question, in the console, with an email.** It says what is stuck, why, what is proposed, what that costs, and what else it touches. The owner's answer starts the work.
4. **It has a budget of its own,** which the owner sets. When that is used up, the owner is told only that work stopped, as today.
5. **What it may propose grows in three steps, each with the owner's yes:** the cause only; then changes to a product's plan and tests; then changes to the factory itself.
6. **What it reads is data.** A log, a page or a record never changes what it was asked to do.

## Alternatives

- **Keep the role in a chat session.** Work waits for the owner to open one, even when the answer is one yes.
- **Give the operator the access the session has.** One wrong conclusion could then merge itself, and nobody would have said yes.
- **Only make each step better at its own work.** This goes on, and gives the operator less to do. Faults between the steps would still have no one to look at them.

## Consequences

- The owner can run the factory from the console and email. A chat session remains for large redesigns.
- Each stop costs a little more, for finding the cause. The owner decides how much with point 4.
- The operator can be wrong about a cause. The gate, the locked tests and the owner's answer stand between that and `main`.

## Concepts

Guidance until its rules are written as criteria with tests (ADR-0045 point 6, J-143).

- ADR-0056-K1 Work that is stuck reaches the owner with its cause and one question, with no chat session open
- ADR-0056-K2 The operator can approve, merge and spend nothing beyond its own budget
