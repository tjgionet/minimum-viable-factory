# ADR-0048: Each project has a monthly budget, and a run that could pass it does not start

Status: Accepted by the owner, 2026-12-26.

Fixes: what a project may spend in a month, and what stops it

Kit lineage: [SPEC section 8 (budgets, E7)](https://github.com/tjgionet/machines-that-learn/blob/main/kit/SPEC.md), which caps a run but not a project; [ADR-0012](ADR-0012-bedrock-through-oidc.md).

## Context

The owner (2026-12-26): "We will move to project based accounting", and "when you create a new project you set a monthly budget and the repo." The console's chat is to "bill against the same project budget". Until now only each run was capped (ADR-0012). Any number of runs could follow one another, and the AWS alert meant to catch that could not see the usage. With two projects, nothing says which one spent what.

## Decision

1. **A project is a product repository.** The owner sets what it may spend in a calendar month (UTC). It spends nothing without that. What is left at the end of a month does not carry over. Only the owner changes the amount, for good or for one month.
2. **Code checks before the first model call.** A paid run for a project starts only if what the project has spent, this month, plus the most the run may cost (ADR-0012), fits the month's budget. Otherwise the run ends without a model call and says what it needs.
3. **Spending is what the runs recorded.** A run counts in the month it started. A call whose cost is unknown counts as the run's whole cap, so the total is never understated.
4. **One paid run at a time.** Two runs that each fit cannot pass the budget together.
5. **The console's chat spends from the same budget.** A conversation is about one project, and every model call in it counts in that project's month. A message is refused before any model call when the most it may cost does not fit what is left. Runs count what the chat has spent, and the chat counts what runs have spent.

## Alternatives

- **An AWS budget per project.** AWS reports cost hours later and by service, not by project, and its alert stops nothing. It stays as a backstop.
- **Lower a run's cap to what is left.** A run would start that cannot finish, and its cost would be lost. Rejected.

## Consequences

- An idea needs a project, with its budget, before the console can talk about it.
- The chat keeps its daily cap as well (ADR-0021). The factory's own reviews belong to no project and keep their run caps (ADR-0012).
- A project waits when its month's budget is reached, until the next month or the owner's answer. How the owner hears of it is [ADR-0049](ADR-0049-the-owner-answers-in-the-console.md).

## Criteria

The rules of this decision that code checks, each with the tests that prove it (ADR-0045 point 6, J-143).

- ADR-0048-C1 A project's paid run starts only within the monthly budget the owner set for it [test: tests/J-176/project-budget.test.ts "a run starts when its whole cap fits what is left of the month, and not when it does not"]
- ADR-0048-C2 The console's chat spends from its project's budget, and a message that may not fit is refused before any model call [test: tests/J-181/chat-budget.test.ts "a message is refused before any model call, and says why, with no project, no budget, or too little left"]
- ADR-0048-C3 A paid run counts what the chat has spent, and does not start if it cannot read it [test: tests/J-181/chat-budget.test.ts "a paid run counts what the chat has spent, and does not start if it cannot read it"]
