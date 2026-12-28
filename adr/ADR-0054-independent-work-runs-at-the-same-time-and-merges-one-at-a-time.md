# ADR-0054: Independent work runs at the same time, and merges one job at a time

Status: Accepted by the owner when they merge it.

Fixes: how much paid work runs at once, and how it reaches a product's main

Kit lineage: [SPEC E6 (parallel workers and the overlap check), section 5 (waves, E2), section 8 (budgets)](https://github.com/tjgionet/machines-that-learn/blob/main/kit/SPEC.md); [ADR-0005](ADR-0005-locked-tests-and-required-checks.md), [ADR-0039](ADR-0039-a-jobs-new-tests-must-fail-before-its-code.md), [ADR-0051](ADR-0051-a-projects-budget-is-its-only-limit-in-dollars.md), [ADR-0053](ADR-0053-an-approved-outcome-starts-its-own-runs.md).

## Context

One paid run at a time was the rule for the whole factory. The owner (2026-12-28): "the speed up is important as i can control the budget, but speed and time are my limiting factors". They chose that different projects run at the same time, and up to three independent jobs of one project.

Two things stood in the way inside one project. A job's tests reached main before its code, so main was red until the code came, and every other job's code failed with it. And two jobs can change the same file.

The budget is not in the way: the most a call may cost is set aside before it is made, in one conditional write (ADR-0051).

## Decision

1. **Different projects' paid work runs at the same time.** What stops one project does not stop another.
2. **Up to three jobs of one project are built at the same time,** when everything each one requires is delivered. Planning, reviewing and revising a project's jobs still happen alone.
3. **A job's tests and its code reach main together, in one merge.** The tests are still written first, by another agent, and are locked from the moment the gate accepts them. The gate checks that the code changed none of them, and that they failed before it (ADR-0039). Main is never red because a job is half built.
4. **One job at a time merges into a project's main, and only after every check has passed on exactly what main will then hold.** When main has moved since a job was tested, the job is tested again on the new main.
5. **A job that no longer fits a main that moved is built again on the new one.** That is not the agent's fault, so it is not one of its tries (ADR-0050). It is still paid for from the project's budget.

## Alternatives

- **Only different projects at the same time.** Simpler, and no two jobs can clash, but one project is no faster. The owner chose otherwise.
- **No limit on jobs.** The more jobs share a file, the more are built twice.
- **Never build two jobs that may change the same file.** Every job of both products so far may change all of `src/`, so nothing would run at the same time.
- **Let code merge while other jobs' tests fail on main.** The gate would have to tell a failure that is expected from one that is not. Rejected: all checks green stays the rule.

## Consequences

- A project can spend its budget up to about three times as fast, and near the end of the month a call may be refused because others have money set aside.
- Jobs that share a file cost an extra build now and then. How often is recorded, so the limit of three can be revisited.
- The most one fault can spend before someone looks is up to three jobs' tries for each project, still within its budget.
- Point 3 replaces the part of ADR-0005 that merged tests to main first. Points 1 and 2 replace "one paid run at a time" in ADR-0051.
- Until the code for it is there, the factory goes on as before, one paid run at a time.

## Concepts

Guidance until its rules are written as criteria with tests (ADR-0045 point 6, J-143).

- ADR-0054-K1 Independent work does not wait for other work
- ADR-0054-K2 A product's main holds only whole jobs, each tested on exactly what main then holds
