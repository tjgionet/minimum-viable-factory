# ADR-0033: Deferrals are revisited by a check, not by memory, starting with a review of all of them now

Status: Accepted by the owner, 2026-12-21.

Fixes: how deferrals are revisited

Kit lineage: [SPEC section 12 (signs of a gap), H2 (a deferral has a reason and an owner)](https://github.com/tjgionet/machines-that-learn/blob/main/kit/SPEC.md), [PRD-001 "Minimum definition"](../prd/PRD-001-outcome-to-proven-software.md), [ADR-0030](ADR-0030-design-findings-are-merged-by-code-then-by-a-reporter.md), [ADR-0031](ADR-0031-builders-get-a-brief-an-index-and-scoped-retrieval.md), [ADR-0032](ADR-0032-evidence-follows-the-code.md).

## Context

PRD-001 defers ten of the kit's controls, each with a reason, an interim control and an owner. It says: "Each one is revisited when the factory has proven ten jobs, or sooner if its sign of a gap (kit SPEC section 12) appears."

The factory has now proven 29 of its own jobs and 13 of Tic Tac Toe's. Only one deferral was ever revisited: E8, in ADR-0030, and only because its sign was obvious (28 findings, about ten distinct). The others drifted unnoticed:

- **E11:** its reason ("small repositories fit a brief") stopped being true, and its interim control ("the worker may read the repository at its branch") was never built (ADR-0031).
- **Evidence and staleness:** proofs read old runs, and findings described screens already fixed (ADR-0032).
- **E9:** its interim control, "after three failed attempts, escalate to the owner", is not in code. J-11 took four implementation attempts (tictactoe#44, #45, #46, #48) before anyone asked why. The owner was told only because the person running the factory noticed.

The rule was right; nothing enforced it. The owner's direction (2026-12-21) is to catch this kind of drift from the kit inside the factory.

## Decision

1. **The deferral table gets two columns:** *Last revisited* (a date and the ADR or note that did it) and *Proven jobs then* (the count at that revisit).
2. **A consistency check enforces the rule,** like the existing workflow checks in `src/consistency/`. Factory CI fails when either:
   - a deferral's *Proven jobs then* is ten or more below the current count of proven jobs (the factory's own, from `graph.md`, plus each product's, from its records), or
   - a deferral has no *Last revisited* entry.

   The fix is a recorded revisit: a short note or an ADR, written by a person or drafted for one. A revisit may simply say "still deferred, sign not seen", with the evidence.
3. **Interim controls are tested like any other rule.** Each deferral's "What version 1 does instead" names the test that shows it is in place, or says "not yet built" in plain words. A missing interim control is drift too, and the check reports it.
4. **This ADR's first revisit, of all ten deferrals, is below.** The owner accepts or changes each row.

| Deferred | Kit | Sign of a gap seen? | Proposed |
|---|---|---|---|
| Parallel workers | E6 | Yes, mildly: J-7, J-9 and J-11 were independent but built one at a time. | Keep deferred; it costs speed, not safety. |
| Follow-up rules | E2 | Yes: design findings turn into new work only when someone drafts an outcome by hand (v2, v3). | Keep deferred until ADR-0032's regression findings exist; then revisit, since they are the first rule-shaped follow-ups. |
| Coverage-driven ranking | E5 | No: the records show which jobs are proven. | Keep deferred. |
| Ensembles for stuck jobs | E9 | Yes, and the interim control is missing: J-11 took four attempts with nothing escalated. | Build the interim control now: code counts refused attempts per job, and after three the frontier stops picking the job and escalates it to the owner. |
| Variant search | E10 | Yes, for test defects: the same class of test flaw, a check that ordinary pages already meet or one that can never pass, escaped four times (J-2, J-10, J-12, J-13). | Revisit after ADR-0032, which creates escaped-defect records; meanwhile, the test-writer lessons (#226, #228) are the hand-made variant fix. |
| Retrieval scope | E11 | Yes. | ADR-0031. |
| Duplicate merging, other findings | E8 | No: other kinds of finding are few. | Keep deferred. |
| Batched escalations | E13 | Yes: escalations reach the owner one at a time, through chat. | Revisit next: an owner's list ("waiting on you") already exists as a script; make it a page or issue the factory keeps current. |
| Mutation testing required | V4 | Partly: mutation checks are run by hand on factory changes, but not on product jobs; no product mutant has been run. | Keep advisory, but record each manual run's result with the change. |
| Agent evaluation sets | V7 | Yes: the test writer and the implementer changed five times in two days (#222 to #231), each with a test that the words are there, but no test that the change helps. | Revisit once ADR-0029's agent versions have a week of work recorded; the v2 builds are the first comparison set. |
| Static analysis and proof review | V1, V5 | No new sign; the type check catches what it was meant to. | Keep deferred. |

## Alternatives

- **Rely on the owner or the operator to remember.** That is what happened, and it failed for four of ten.
- **Revisit on a calendar.** Simpler, but the kit ties revisits to signs of a gap and to volume, not to time. The proven-jobs count is the volume measure PRD-001 already chose.
- **Fail CI on every sign of a gap, automatically detected.** Most signs need judgement (for example "the same finding appears many times"). The check enforces only that a person looked; the look itself stays a person's decision.

## Consequences

- PRD-001's deferral table gains the two columns and the revisit above, once accepted.
- A job under PRD-002 builds the consistency check, tests first.
- The E9 interim control becomes its own small job.
- The factory now fails its own CI when it has drifted from a promise it made about the kit, the way it already fails on an unsafe workflow.

## Criteria

The rules of this decision that code checks, each with the tests that prove it (ADR-0045 point 6, J-143).

- ADR-0033-C1 Deferrals are revisited by a check [test: tests/J-114/deferrals.test.ts "a deferral revisited at 30 proven jobs passes at 39 and fails at 40"]
- ADR-0033-C2 A job refused three times is escalated, not retried [test: tests/J-115/attempt-records-gate.test.ts "three refusals recorded by the gate take the job off the frontier; the owner's send-back puts it back"]
- ADR-0033-C3 The gate closes the pull request of an implementation it refused [test: tests/J-119/close-refused.test.ts "an open pull request the gate opened is commented on, then closed"]
- ADR-0033-C4 The factory's documents agree with themselves and with kit 0.12.0 [test: tests/J-141/repo-consistency.test.ts "the factory's own documents are consistent"]
- ADR-0033-C5 Every factory ADR is written as criteria with tests and concepts [test: tests/J-143/adr-mandates.test.ts "every factory ADR is written as criteria and concepts, and every criterion's tests exist"]
- ADR-0033-C6 Nothing records whether a job is proven [test: tests/J-148/no-job-proof.test.ts "the frontier holds jobs not yet delivered, and delivered jobs whose work no longer holds"]
