# ADR-0053: An approved outcome starts its own runs

Status: Accepted by the owner when they merge it.

Fixes: what may start a run that spends money, and what stops it

Kit lineage: [SPEC sections 3 and 8 (the loop, budgets, escalation)](https://github.com/tjgionet/machines-that-learn/blob/main/kit/SPEC.md) and section 9 (H3); [ADR-0002](ADR-0002-github-actions-owner-only.md), [ADR-0014](ADR-0014-changes-reach-main-through-the-gate.md), [ADR-0051](ADR-0051-a-projects-budget-is-its-only-limit-in-dollars.md).

## Context

The owner started every paid run by hand: to plan an outcome, to review its jobs, and to build each one. The owner (2026-12-27): "once I approve outcomes I expect that the factory starts and continues until the budget is" used up "or there is an elevation that needs human review". And on 2026-12-28: "I also want to change the mandate that only I can approve paid runs".

What holds the spending is no longer who starts a run. It is the project's monthly budget, which the owner sets and each model call is held to.

## Decision

1. **Approving an outcome approves the runs it needs,** up to what is left of its project's monthly budget. Planning, reviewing, building, and searching for faults like one that a run showed (ADR-0052) then start with no act of the owner.
2. **Only the factory itself or the owner starts a paid run.** It is started by the owner, by a schedule of this repository, or by another run of this repository's `main`. Nothing a stranger does starts one, and neither does an outcome that did not come through the owner's approval.
3. **It stops by itself** when the budget is reached, or when all that is left waits for the owner. The owner is told why.
4. **The owner can stop it at any time,** and it stays stopped until they start it again.
5. **Nothing else becomes automatic.** The owner still approves outcomes, budgets, decisions, and changes to the factory. The console still holds no credential that can start a run.

## Alternatives

- **Go on starting each run by hand.** The factory waits for the owner between steps that need no decision.
- **Ask for approval of each run's cost.** The budget already limits it, and the owner would approve the same thing again and again.
- **Let other people start paid runs.** No one has asked to. It would need a rule for who may spend whose budget.

## Consequences

- A project can use its whole month's budget with no one watching. A smaller budget is how the owner limits that.
- A fault of the factory can spend money again and again before someone looks. A job's six tries (ADR-0050), one paid run at a time, and each run's own limits (ADR-0051) bound it.
- Until J-193 is built, the owner still starts each run.

## Concepts

Guidance until its rules are written as criteria with tests (ADR-0045 point 6, J-143).

- ADR-0053-K1 An approved outcome is built with no other act of the owner, within its project's budget
- ADR-0053-K2 Nothing a stranger does starts a paid run, and the owner can stop them all
