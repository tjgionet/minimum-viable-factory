# ADR-0050: Unproven work comes back up to five times, each time another way

Status: Accepted by the owner, 2026-12-26.

Fixes: how often a job is tried and what each try must do differently, what a challenge is about, where unproven work that no job covers goes, and that every criterion of a product passes the same checks for now

Kit lineage: [SPEC sections 2, 3, 4, 6, 7 and 8, version 0.21.1](https://github.com/tjgionet/machines-that-learn/blob/v0.21.1/kit/SPEC.md), [its adoption guide](https://github.com/tjgionet/machines-that-learn/blob/v0.21.1/kit/adopting/0.21.0.md), [ADR-0025](ADR-0025-review-rounds-are-limited-then-the-owner-decides.md), [ADR-0035](ADR-0035-a-refused-attempt-leaves-a-fact-the-next-attempt-reads.md), [ADR-0047](ADR-0047-mandates-and-jobs-without-proof-or-status.md).

## Context

The factory stopped a job after three refused attempts. That was an interim limit from before an attempt was shown what the last one got wrong. Three more gaps showed when kit 0.21 was read against the code:

- The count never started again after a success. A job refused twice, then delivered, and broken months later had one attempt left.
- When two delivered jobs had pursued a criterion that turned red, both came back to fix the same thing.
- A challenge was held against a job, though a job is not what is proven (ADR-0047).

## Decision

1. **A job is tried once and re-queued up to five times in a row.** Then it waits for the owner, who sends it back or changes the work (ADR-0025). A delivery starts the count again; so does the owner's send-back. The project's budget (ADR-0048) still limits what the attempts cost together.
2. **Each attempt states its approach.** The next one is shown the approaches already tried against the same tests, with what failed (ADR-0035, ADR-0037), and must choose another. Code refuses one that repeats an earlier approach.
3. **One job comes back for a criterion that is not proven:** none while a job not yet delivered pursues it, otherwise the job delivered last.
4. **A challenge is to a criterion.** The reviewer names the one it is about; for something the criteria leave out, the one it comes closest to. While a criterion is challenged, no job that pursues it is dispatched.
5. **A criterion that is not proven and that no job covers is listed,** so that work can be planned for it.
6. **The kinds of proof are postponed.** Kit 0.21 gives each criterion a kind (`behavior`, `static` or `human`) that sets the checks it must pass. The factory follows kit 0.21.1, except kinds of proof.
   - **Why:** nothing needs them yet. On 2026-12-26 each of tictactoe's 134 live criteria passed both required checks; each rule about code passed a check of its own that caught a deliberate violation, and what did not run no longer counts as a pass (J-188); and no "Done when" line rested on judgment alone. Guidance only a person can judge is attached to the outcome as a concept.
   - **Revisit when** a criterion can't be proven because a required check doesn't fit it, or when the owner wants a person's sign-off to count as proof.

## Alternatives

- **Keep three attempts.** It hands the owner jobs that a differently informed attempt may still finish. An attempt at a tictactoe job cost about $0.17 (ADR-0035).
- **Let a model judge whether two approaches are the same.** Another call for each attempt, and a judgement code cannot check. Code catches an exact repeat; the instruction and the list do the rest.

## Consequences

- Challenges recorded before this decision name a job. They keep holding that job until they are closed.
- A job whose criteria are not in the product's graph is challenged as a whole: holding too much is safer than holding nothing.

## Criteria

The rules of this decision that code checks, each with the tests that prove it (ADR-0045 point 6, J-143).

- ADR-0050-C1 A job that has used its attempts waits for the owner, whose send-back puts it back [test: tests/J-115/attempt-records-gate.test.ts "six refusals recorded by the gate take the job off the frontier; the owner's send-back puts it back"]
- ADR-0050-C2 A delivery starts the count of attempts again [test: tests/J-184/requeues.test.ts "a job has a first try and five re-queues; a delivery starts the count again, with five"]
- ADR-0050-C3 An approach already tried is not tried again [test: tests/J-184/approach.test.ts "an approach that repeats one already tried is sent back, and refused on the last turn"]
- ADR-0050-C4 One job comes back for a criterion that is not proven [test: tests/J-184/requeues.test.ts "for a criterion that turned red, only the job delivered last returns, and none while an undelivered job pursues it"]
- ADR-0050-C5 A challenge is to a criterion and holds every job that pursues it [test: tests/J-185/challenges-on-criteria.test.ts "a challenge is to the criterion it names, holds every job that pursues it, and is dismissed as before"]
- ADR-0050-C6 Unproven criteria that no job covers are listed [test: tests/J-186/unpursued.test.ts "a criterion no job pursues is listed until it is proven; one pursued or replaced is not"]
