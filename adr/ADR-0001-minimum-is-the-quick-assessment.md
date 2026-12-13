# ADR-0001: The minimum is the kit's Quick Assessment

Status: Moved out of the ADRs on 2026-12-13 to PRD-001: the minimum is a scope decision. The text is kept as history.

## Context

"Minimum viable" needs a definition that is not a matter of taste. The kit gives one: its Quick Assessment asks eleven questions, and a worrying answer to any of them means the workflow can be fooled, steered, or not measured. Questions 2 to 6 are stop-ship.

The kit also describes much more than those eleven questions cover. Building all of it before the factory produces any software would take too long to learn anything from.

## Decision

1. Version 1 is done when the factory proves one real outcome end to end (PRD-001) and gives a safe answer, with evidence, to all eleven Quick Assessment questions. The answers are recorded in `assessment/quick-assessment-v1.md` by the owner, in the form the kit's report template uses.
2. Stop-ship questions (2 to 6) are built first, before anything that makes the factory faster.
3. Everything below is deferred. Each is a control the kit expects that version 1 leaves off, recorded here as H2 requires: a reason and an owner.

| Deferred | Kit | Why it can wait | What version 1 does instead |
|---|---|---|---|
| Parallel workers and the overlap check | E6 | One worker at a time is slower, not less safe. | The coordinator dispatches one intent at a time. |
| Follow-up rules from new facts | E2 | Needs a body of facts first. | The coordinator re-ranks after every result; follow-ups are added by hand. |
| Coverage-driven ranking | E5 | Ranking by dependency and priority is enough for small outcomes. | Rank by `requires` order, then priority. |
| Ensembles for stuck jobs | E9 | Needs failure history. | After three failed attempts, escalate to the owner. |
| Variant search after escaped defects | E10 | Needs escaped defects. | An escaped defect reopens its job and is escalated. |
| Retrieval scope and index | E11 | Small repositories fit a brief. | The brief is computed by code and capped; the worker may read the repository at its branch, nothing else. |
| Duplicate merging and reporter role | E8 | Low volume. | Findings are listed as they come. |
| Ranked, batched escalations | E13 | One owner, low volume. | Escalations go to one open issue, newest first. |
| Mutation testing as a required check | V4 | Tooling per language is unproven (kit roadmap item 3). | Advisory: run where a tool works, recorded, not blocking. |
| Agent evaluation sets per role | V7 | Needs past intents with known results. | Agent versions are pinned and recorded on every claim, so a later evaluation can find what each version did. |

Owner of every deferral: the repository owner. Each one is revisited when the factory has proven ten jobs, or sooner if its sign of a gap (kit SPEC section 12) appears.

## Consequences

- Version 1 is slower than the kit's full design, and fully as honest: nothing on the deferred list weakens questions 1 to 7.
- The deferral list is the version 2 backlog. Removing an item means building it and supersedes this ADR.
