# ADR-0036: A send-back keeps the job's last fact, unless the job's tests changed

Status: Accepted by the owner, 2026-12-21. Amends [ADR-0035](ADR-0035-a-refused-attempt-leaves-a-fact-the-next-attempt-reads.md) point 2.

Fixes: whether a send-back keeps the job's last fact

Kit lineage: [SPEC section 5 (facts are stamped with the commit they were observed at)](https://github.com/tjgionet/machines-that-learn/blob/main/kit/SPEC.md), [E9 and its sign of a gap in section 12](https://github.com/tjgionet/machines-that-learn/blob/main/kit/SPEC.md), [ADR-0033](ADR-0033-deferrals-are-revisited-by-a-check-not-by-memory.md) (J-115), [ADR-0041](ADR-0041-a-test-changes-only-under-a-rule-the-gate-checks.md).

## Context

ADR-0035 shows the implementer its job's latest refused attempt "since the owner's last send-back". J-115 escalates a job after three refusals, and only the owner's send-back puts it back on the frontier. So the attempt after an escalation, the one that most needs the fact, never sees it: the send-back that allows it also hides every fact before it.

That is J-17 now. Its third attempt (tictactoe #78) left J-17's first fact: the J-17 test "after game ends a new game restores uniform empty-cell appearance" failed on phone and desktop with "Expected rgb(255, 255, 255), received rgb(232, 232, 232)". J-17 is escalated, and a send-back would hide that fact from attempt four.

The reset was meant for one case: the owner fixed the job's tests, so an old failure may no longer apply. A fact is stamped with the commit it was observed at (its `base`), so code can tell that case apart.

## Decision

1. **The implementer's brief shows the job's latest refused attempt that has a fact, whether or not the owner has sent the job back since.**
2. **Unless the job's tests changed after it.** The gate records with each fact a SHA-256 of the job's own test files (`tests/<job>/`, paths and contents, in path order) at the attempt's base. The brief computes the same over the snapshot. If they differ, the fact is not shown, because the tests it failed are not the tests the job has now.
3. **J-115's count is unchanged:** a send-back still resets it.
4. **A fact recorded before this ADR has no tests hash, and is shown as if the tests had not changed.** Only one exists: J-17's, from tictactoe #78. J-17's tests have not changed since (they are locked and no fix was made).

## Alternatives

- **Keep ADR-0035's rule.** An escalated job's next attempt is always uninformed, which repeats J-17's three identical refusals after every escalation.
- **Always show the latest fact.** After the owner fixes a wrong test, the builder would be told to fix failures that are no longer there.
- **Let the owner choose, in the send-back's reason.** It is a judgement code can make from the tests themselves.

## Consequences

- J-118 (PRD-001) builds it. One locked J-117 test, "after the owner sends the job back, the brief shows no previous attempt", is replaced by two: a send-back with the same tests keeps the fact, and a send-back after the job's tests changed hides it. That is a locked-test change (ADR-0041) for the owner to approve.
- Once J-118 is proven, the owner's send-back of J-17 lets its fourth attempt see the third's fact.

## Criteria

The rules of this decision that code checks, each with the tests that prove it (ADR-0045 point 6, J-143).

- ADR-0036-C1 A send-back keeps the job\'s last fact, unless the job\'s tests changed [test: tests/J-118/fact-after-send-back.test.ts "after a send-back, a fact whose job's tests changed since is not shown"]
- ADR-0036-C2 The implementer\'s brief lists every failure that still applies [test: tests/J-120/earlier-failures.test.ts "an earlier attempt's failures are listed beside the latest's, with only the latest diff"]
