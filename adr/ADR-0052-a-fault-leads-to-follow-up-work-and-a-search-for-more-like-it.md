# ADR-0052: A fault leads to follow-up work, and to a search for more like it

Status: Accepted by the owner when they merge it.

Fixes: how a fault the factory meets becomes work, and how others like it are found

Kit lineage: [SPEC section 3 (follow-ups from facts, E2) and section 5 (variant search, E10)](https://github.com/tjgionet/machines-that-learn/blob/main/kit/SPEC.md); [ADR-0029](ADR-0029-agent-changes-are-versioned-and-lessons-must-be-general.md), [ADR-0032](ADR-0032-evidence-follows-the-code.md), [ADR-0051](ADR-0051-a-projects-budget-is-its-only-limit-in-dollars.md).

## Context

The owner (2026-12-28), of follow-up jobs made automatically and of searching for similar faults: "This will help us continually improve the factory as we keep testing".

Building Pong showed one fault of the factory after another, J-195 to J-210. Each became a job only because someone read a failed run and wrote it down, and none led to a search for the same fault elsewhere. The first search by hand, on 2026-12-28 for J-210's fault (text cut to a limit so that the part that matters is lost), found one: J-213.

## Decision

1. **Code turns what the records show into follow-ups, by rules written as code.** A follow-up names what triggered it, with the run. The same cause makes one follow-up, however often it is seen.
2. **A fault leads to a search for more like it.** An agent may describe the pattern and sort what is found. Code does the searching, over the factory, what it gives each new project, and its projects. Each match that holds up is a follow-up linked to the first fault. What was searched is recorded even when nothing is found.
3. **A follow-up is a proposal.** Recording one and searching need no approval. Changing the factory because of one does, as any change does (ADR-0014). So does a new rule, or a new check made from a pattern.
4. **A search spends from the budget of the project whose run showed the fault** (ADR-0051), and does not start if it does not fit.

## Alternatives

- **Go on by hand.** It finds a fault only when it stops a run, and the search for others is forgotten.
- **Let the factory change itself without the owner.** A wrong rule would then change what checks every project. Rejected.
- **Let a model decide what deserves a follow-up.** It cannot be checked, and costs a call for each run. A model may propose a rule instead.

## Consequences

- The owner sees more proposals. One follow-up per cause keeps the list short; ranking it stays deferred (PRD-001, E13).
- A search leaves less of the project's month for building.

## Concepts

Guidance until its rules are written as criteria with tests (ADR-0045 point 6, J-143).

- ADR-0052-K1 A fault leads to one follow-up per cause, and to a search for more like it
- ADR-0052-K2 A follow-up changes nothing in the factory until the owner accepts it
