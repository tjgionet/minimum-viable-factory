# ADR-0037: The implementer's brief lists every failure that still applies, not only the latest attempt's

Status: Accepted by the owner, 2026-12-22 ("A it is. Yes per your recommendation"). Amends [ADR-0035](ADR-0035-a-refused-attempt-leaves-a-fact-the-next-attempt-reads.md) point 2 and [ADR-0036](ADR-0036-a-send-back-keeps-the-last-fact-unless-the-tests-changed.md).

Fixes: which failures the implementer's brief lists

Kit lineage: [SPEC section 5 (facts reach later intents)](https://github.com/tjgionet/machines-that-learn/blob/main/kit/SPEC.md), [E9's sign of a gap in section 12](https://github.com/tjgionet/machines-that-learn/blob/main/kit/SPEC.md).

## Context

ADR-0035 shows the implementer the latest refused attempt's fact only. When two of a job's requirements pull against each other, that trades one failure for another:

- J-19 (fit a 375×667 screen): attempt 1 shrank J-5's result message (18 px text, 35 px tall); attempt 2 saw that, fixed it, and shrank J-6's play-again button to 56 px instead.
- J-15: attempt 2 fixed J-6's and J-5's sizes; attempt 3 saw only attempt 2's failure and broke both again.

Both sets fit on the screen together. The implementer only ever saw half of them.

## Decision

1. **The brief keeps the latest fact as now** (its failures, its diff), under ADR-0036's rule.
2. **It adds the failing tests of the job's earlier refused attempts whose tests hash equals the job's current tests,** at most the four before the latest. Each failing test (file, project, title) is listed once, with its most recent message, and only if the latest attempt's failures do not already list it; failing unit test files likewise. They come under "Tests that failed in earlier attempts too: fix them together".
3. **Earlier diffs are not shown,** to keep the brief small; their failures are what the implementer needs.
4. **A fact with no tests hash is never combined.** It predates ADR-0036, so code cannot tell whether its failures still apply. (It is still shown when it is the latest, as ADR-0036 says.)

## Alternatives

- **Keep the latest only.** It produced the trades above, at about $0.60 an attempt and one step closer to escalation each time.
- **Show every earlier fact whole, diffs included.** The diffs can each be 8,000 characters and add little once their failures are listed.

## Consequences

- J-120 (PRD-001) builds it, with a new test file; no locked test changes.
- J-19's third attempt waits for J-120, and sees the J-5 and J-6 failures together.

## Criteria

The rules of this decision that code checks, each with the tests that prove it (ADR-0045 point 6, J-143).

- ADR-0037-C1 The implementer\'s brief lists every failure that still applies [test: tests/J-120/earlier-failures.test.ts "an earlier attempt's failures are listed beside the latest's, with only the latest diff"]
