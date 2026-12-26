# ADR-0048: Each project has a budget, and a run that could pass it does not start

Status: Proposed. Merging this is the owner's acceptance.

Fixes: what a project may spend, and what stops it

Kit lineage: [SPEC section 8 (budgets, E7)](https://github.com/tjgionet/machines-that-learn/blob/main/kit/SPEC.md), which caps a run but not a project; [ADR-0012](ADR-0012-bedrock-through-oidc.md).

## Context

The owner (2026-12-26): "We will move to project based accounting", and wants to approve a project's budget from the console. Until now only each run was capped (ADR-0012). Any number of runs could follow one another, and the AWS alert meant to catch that could not see the usage. With two projects, nothing says which one spent what.

## Decision

1. **A project is a product repository.** It may spend what the owner has approved for it in total, and nothing without an approval. Only the owner approves an amount.
2. **Code checks before the first model call.** A paid run for a project starts only if what the project has spent, plus the most the run may cost (ADR-0012), fits its budget. Otherwise the run ends without a model call and says what it needs.
3. **Spending is what the runs recorded.** A call whose cost is unknown counts as the run's whole cap, so the total is never understated.
4. **One paid run at a time.** Two runs that each fit cannot pass the budget together.

## Alternatives

- **An AWS budget per project.** AWS reports cost hours later and by service, not by project, and its alert stops nothing. It stays as a backstop.
- **Lower a run's cap to what is left.** A run would start that cannot finish, and its cost would be lost. Rejected.

## Consequences

- What was spent before runs were recorded in a project's records (2026-12-23) is not counted against it.
- The console's chat is not a project's run. It keeps its own daily cap (ADR-0021), and so do the factory's own reviews (ADR-0012).
- A project waits when its budget is reached. How the owner hears of it is [ADR-0049](ADR-0049-the-owner-answers-in-the-console.md).

## Concepts

Guidance until its rules are written as criteria with tests (ADR-0045 point 6, J-143).

- ADR-0048-K1 A project's paid run starts only within the budget the owner approved for it
