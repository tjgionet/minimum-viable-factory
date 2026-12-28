# ADR-0051: Each project has a monthly budget, and it is the only limit in dollars

Status: Accepted by the owner when they merge it.

Fixes: what a project may spend in a month, and what stops it

Kit lineage: [SPEC section 8 (budgets, E7)](https://github.com/tjgionet/machines-that-learn/blob/main/kit/SPEC.md), which caps a run but not a project; [ADR-0012](ADR-0012-bedrock-through-oidc.md).

## Context

The owner (2026-12-26): "We will move to project based accounting", and the console's chat is to "bill against the same project budget". On 2026-12-27, of the US$3 each run was also capped at: it "seems arbitrary and I propose removing it"; and "I expect to hit the budget".

A run started only if US$3 was left, so the last US$3 of a month was never spent, though the dearest run had cost about US$0.70. While a build ran, the chat set US$6 aside for it. And the cap did not bound a run: it was read between calls, so the last call could pass it.

## Decision

1. **A project is a product repository.** The owner sets what it may spend in a calendar month (UTC). It spends nothing without that. What is left at the end of a month does not carry over. Only the owner changes the amount, for good or for one month.
2. **Each model call is held to what is left, before it is made.** The most it may cost is set aside first, and a call that does not fit is not made. The run then stops and says what it needed. A run has no limit in dollars of its own. Its limits on calls, tokens and minutes stay (ADR-0012): they stop a run that goes wrong before it spends the month.
3. **One record of the month, which the runs and the chat share.** When a call ends, what it cost takes the place of what was set aside. A call whose cost is unknown counts as the most it could have cost, so the total is never understated. A run counts in the month it started.
4. **How much runs at once is another decision:** [ADR-0054](ADR-0054-independent-work-runs-at-the-same-time-and-merges-one-at-a-time.md). A call's money is set aside before it is made, so the budget holds however many runs there are.
5. **The console's chat spends from the same budget.** A conversation is about one project. A message is refused before any model call when the most it may cost does not fit what is left.
6. **A paid run may read that record and add to it, and nothing more.** It does so with a role for that one table. The role that calls models still can do nothing else. If the record cannot be read or written, no call is made.

## Alternatives

- **An AWS budget per project.** AWS reports cost hours later and by service, not by project, and its alert stops nothing. It stays as a backstop.
- **Keep a run's cap in dollars, and lower it.** It still strands that much every month, and still does not bound the last call.
- **Pause a project's chat while a build runs.** No new permission, but the owner cannot talk about a project while it is being built.

## Consequences

- An idea needs a project, with its budget, before the console can talk about it.
- A run can stop midway when the month runs out, and what that run spent on the unfinished work is lost. At most one run a month ends so.
- What a call may cost at most is well above what it does cost, so a little of the month can still be left over: up to about US$1.50 before a long build call, much less before a review.
- The chat keeps its daily cap as well (ADR-0021). The factory's own reviews belong to no project; only their calls, tokens and minutes limit them.
- Code of an agent's job holds a permission to write the record. The model it calls does not: it is offered no tool that reaches AWS.
- How the owner hears that a budget is reached is [ADR-0049](ADR-0049-the-owner-answers-in-the-console.md).

## Criteria

The rules of this decision that code checks, each with the tests that prove it (ADR-0045 point 6, J-143).

- ADR-0051-C1 A project's paid run starts only while something is left of the monthly budget the owner set for it [test: tests/J-176/project-budget.test.ts "a run starts while anything is left of the month, and not when nothing is"]
- ADR-0051-C2 The console's chat spends from its project's budget, and a message that may not fit is refused before any model call [test: tests/J-181/chat-budget.test.ts "a message is refused before any model call, and says why, with no project, no budget, or too little left"]
- ADR-0051-C3 A paid run counts what the table holds, and does not start if it cannot read it [test: tests/J-181/chat-budget.test.ts "a paid run counts what the chat has spent, and does not start if it cannot read it"]
- ADR-0051-C4 A run stops before the first call that does not fit the month, and keeps what it recorded [test: tests/J-194/month-meter.test.ts "a run stops before the first call that does not fit the month, and its record says so"]
