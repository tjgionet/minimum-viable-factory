# ADR-0035: A refused attempt leaves a fact, and the next attempt at the job reads it

Status: Accepted by the owner, 2026-12-21.

Fixes: what a refused attempt leaves for the next attempt

Kit lineage: [SPEC section 5 (facts: "Before stopping, a worker writes back what it learned that a later intent could use, each fact anchored to the assets it concerns and stamped with the commit it was observed at")](https://github.com/tjgionet/machines-that-learn/blob/main/kit/SPEC.md), [section 4, E9, and its sign of a gap in section 12 ("A stuck job is retried the same way, by the same strategy, until the budget runs out")](https://github.com/tjgionet/machines-that-learn/blob/main/kit/SPEC.md), [section 5 (E11: the brief holds what the worker needs to begin)](https://github.com/tjgionet/machines-that-learn/blob/main/kit/SPEC.md), [ADR-0033](ADR-0033-deferrals-are-revisited-by-a-check-not-by-memory.md), [ADR-0031](ADR-0031-builders-get-a-brief-an-index-and-scoped-retrieval.md), [ADR-0029](ADR-0029-agent-changes-are-versioned-and-lessons-must-be-general.md), [ADR-0007](ADR-0007-untrusted-input-and-tool-allowlist.md).

## Context

J-17 in Tic Tac Toe was refused twice (tictactoe #76 and #77) for the same reason. Both times the implementer kept `.cell:hover { background-color: #e8e8e8 }`, and both times the J-17 test "after game ends a new game restores uniform empty-cell appearance" failed on phone and desktop with "Expected rgb(255, 255, 255), received rgb(232, 232, 232)". Both attempts read the same two files and cost the same $0.17. J-11 took four attempts the same way.

The implementer never learns why an attempt was refused. The gate records each refusal for J-115 (ADR-0033) with its reason and a one-line detail ("check test ended failure"), but nothing reaches the next brief. That is the sign of a gap the kit names for E9. J-115's interim control escalates after three refusals; it does not make the next attempt any different.

The kit's answer is a fact: what the attempt learned, anchored and stamped, given to later work. Here, the failure is already in the product's CI. Its `test-report` artifact has Playwright's JSON report and the per-file unit results, and the gate already reads that artifact to record evidence (`src/gate/job-evidence.ts`).

## Decision

1. **When the gate refuses an implementation for failed checks, it records a fact with the refused attempt.** It is anchored to the job and to the files the attempt changed, and stamped with the attempt's base commit. It holds:
   - the files the attempt changed, with its diff, capped at 8,000 characters;
   - each failing test: its file, its title, its project (phone or desktop), and the first 600 characters of its error message, with terminal colour codes removed; at most 10 tests;
   - each failing unit test file, and the type check's first 2,000 characters when it failed.

   The fact is computed by code from CI's own report, not written by a model. If the report cannot be read, the fact says so, and the refusal is still recorded.
2. **The implementer's brief includes the latest such fact for its job, since the owner's last send-back.** It goes after the job's criteria, as marked data (ADR-0007), under the heading "Your previous attempt at this job was refused", with the instruction to change the approach, not repeat it. It counts toward `BRIEF_CHARS`. Only the latest attempt's fact is given, so the brief does not grow with each refusal.
3. **The test writer does not get it.** Its tests are locked once merged, and a failed implementation is not evidence that the tests are wrong. A test the owner judges wrong goes through ADR-0041 as now.
4. **This is an agent change under ADR-0029.** The implementer's instructions gain one general rule: "when a previous attempt is shown, find the cause of each failure in it before writing; do not propose the same change again". Its version changes. The rule names no product, so it stays general.
5. **J-115 is unchanged.** Three refusals still escalate to the owner. The difference is that the second and third attempts are informed ones.

## Alternatives

- **Retry and let J-115 escalate.** That spends two more attempts and the owner's time on something the CI report already explains.
- **The kit's full E9: two or three sibling attempts with different strategies.** That is the deferred control. It costs several times as much per hard job and needs parallel workers (E6, also deferred). A fact is the cheapest version of "a different strategy": the same worker, told what went wrong.
- **Give the whole Playwright report or CI log.** It can be large and would push the brief's files out. The caps keep the fact small.
- **Have a model summarise the failure.** Code can extract the failing tests and their messages exactly. A model adds cost and can misreport them.

## Consequences

- J-117 (PRD-001): the gate records the fact with a refused attempt, and the implementer's brief shows the latest one.
- J-17 waits until J-117 is proven. Its third attempt is then the first informed one. If it is refused again, J-115 escalates it to the owner as before.
- The refused-attempt records on the product's records branch grow by at most about 15,000 characters per refusal.
- Test output can contain text from the product's pages. The product is the factory's own work, but the fact is still passed as marked data, never as instructions.

## Criteria

The rules of this decision that code checks, each with the tests that prove it (ADR-0045 point 6, J-143).

- ADR-0035-C1 A refused attempt leaves a fact, and the next attempt at the job reads it [test: tests/J-117/brief-fact.test.ts "the implementer's brief shows the latest refused attempt's failures and diff, marked, after the job's brief"]
- ADR-0035-C2 A send-back keeps the job\'s last fact, unless the job\'s tests changed [test: tests/J-118/fact-after-send-back.test.ts "after a send-back, a fact whose job's tests changed since is not shown"]
- ADR-0035-C3 The implementer\'s brief lists every failure that still applies [test: tests/J-120/earlier-failures.test.ts "an earlier attempt's failures are listed beside the latest's, with only the latest diff"]
