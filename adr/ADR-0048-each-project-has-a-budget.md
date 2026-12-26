# ADR-0048: Each project has a monthly budget, and a run that could pass it does not start

Status: Proposed. Merging this is the owner's acceptance.

Fixes: what a project may spend in a month, and what stops it

Kit lineage: [SPEC section 8 (budgets, E7)](https://github.com/tjgionet/machines-that-learn/blob/main/kit/SPEC.md), which caps a run but not a project; [ADR-0012](ADR-0012-bedrock-through-oidc.md).

## Context

The owner (2026-12-26): "We will move to project based accounting", and "when you create a new project you set a monthly budget and the repo." Until now only each run was capped (ADR-0012). Any number of runs could follow one another, and the AWS alert meant to catch that could not see the usage. With two projects, nothing says which one spent what.

## Decision

1. **A project is a product repository.** The owner sets what it may spend in a calendar month (UTC). It spends nothing without that. What is left at the end of a month does not carry over. Only the owner changes the amount, for good or for one month.
2. **Code checks before the first model call.** A paid run for a project starts only if what the project has spent, this month, plus the most the run may cost (ADR-0012), fits the month's budget. Otherwise the run ends without a model call and says what it needs.
3. **Spending is what the runs recorded.** A run counts in the month it started. A call whose cost is unknown counts as the run's whole cap, so the total is never understated.
4. **One paid run at a time.** Two runs that each fit cannot pass the budget together.

## Alternatives

- **An AWS budget per project.** AWS reports cost hours later and by service, not by project, and its alert stops nothing. It stays as a backstop.
- **Lower a run's cap to what is left.** A run would start that cannot finish, and its cost would be lost. Rejected.

## Consequences

- The console's chat is not a project's run. It keeps its own daily cap (ADR-0021), and so do the factory's own reviews (ADR-0012).
- A project waits when its month's budget is reached, until the next month or the owner's answer. How the owner hears of it is [ADR-0049](ADR-0049-the-owner-answers-in-the-console.md).

## Concepts

Guidance until its rules are written as criteria with tests (ADR-0045 point 6, J-143).

- ADR-0048-K1 A project's paid run starts only within the monthly budget the owner set for it
