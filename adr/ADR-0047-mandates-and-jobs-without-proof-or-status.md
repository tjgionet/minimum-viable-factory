# ADR-0047: Mandates, and jobs without proof or status

Status: Accepted by the owner, 2026-12-24.

Fixes: whether a job is proven, and what a job record holds

Kit lineage: [SPEC sections 2, 3, 4, 6, 7, 11 and 14, version 0.15.0](https://github.com/tjgionet/machines-that-learn/blob/main/kit/SPEC.md) (machines-that-learn #13, released as [v0.15.0](https://github.com/tjgionet/machines-that-learn/releases/tag/v0.15.0)), [ADR-0045](ADR-0045-sources-are-manifested-by-criteria-and-the-criterion-is-what-is-proven.md), [ADR-0046](ADR-0046-every-change-is-checked-for-consistency-with-the-repository.md), [ADR-0022](ADR-0022-each-product-has-its-own-repository.md), [ADR-0033](ADR-0033-deferrals-are-revisited-by-a-check-not-by-memory.md).

## Context

The owner (2026-12-24): job records "are friendly for planning future work, but rather the PR serves as their historical record, not additional data types"; "test coverage is direct from tests to criterion now, not tied to jobs"; and "mandate" for what ADR-0045 called a source. Before deciding, the owner asked what the change would break. A read of the factory found the breaks are in the job's ID used as a namespace and in its history, not in the planning row:

- **Safety:** the gate reads a job's anchors from main, never from the patch (`job-writer.ts:80–101`); the tests stage writes only `tests/J-n/`, which then locks (`job-patch.ts:72`, `patch.ts:84`); the test-change rules and the locked-test index know only `tests/J-n/` (`test-change.ts:40`, `locked-tests.ts:13`); the early-pass check finds a job's tests by that folder's history (`early-pass.ts:24–34`); retry limits and escalation are kept per job (`store/attempts.ts`).
- **Lifetime:** a job is two pull requests, tests then code; a record removed after the first is gone before the second.
- **Meaning:** `requires` cannot tell a finished job from a missing one; the records refuse a job graph.md does not hold; inherited requirements and waivers are kept per job (ADR-0045 point 5); WO1, cost per proven job, regressions, and ADR-0033's count of proven jobs (run in CI) are per job; 81 of 174 locked test files build job structures.

## Decision

1. **Mandate** replaces "source" (ADR-0045): a product mandate (a PRD: an outcome and its Done when), an architecture mandate (an ADR), or an enterprise mandate (an enterprise requirement), each made of criteria and concepts.
2. **A job is not proven.** Nothing in the repository or the records says a job is proven or open. Criteria, mandates and outcomes are proven (ADR-0045, J-136). The factory's own graph.md stops being a ledger of proof links: its history is its pull requests.
3. **A job is a plan item until its final pull request merges.** Before its pass, a job holds only what it pursues, its anchors and its `requires`, written and merged through the owner's path, so the gate still reads scope from main (ADR-0022). The gate records each pull request of a job it merges, a delivery; the code pull request is final. When the final one merges, the plan item leaves graph.md; its pull requests are its record.
4. **The job's ID stays a name.** `tests/J-n/`, the branches and the records keep it, so the test lock, the test-change rules, the early-pass check and the retry limits work as now. The records accept the IDs of delivered jobs. A `requires` naming a job that has left graph.md is met only if the records show its final delivery; otherwise the consistency check (ADR-0046) fails.
5. **Mandates attach to criteria.** Enterprise mandates, and architecture mandates with criteria, attach to each criterion of a product mandate in their scope, by the anchors of the jobs that pursued it; a waiver is for one criterion and one mandate. A criterion is proven when it is tested and every mandate it inherits is met or waived (kit `proven_criterion_ids`).
6. **Measures** are per delivered job (WO1 from the plan item's merge to its final delivery; WO2 to WO6 per delivered job) and per met outcome (ADR-0045 point 8). Claim accuracy confirms a report when every criterion the job pursued is proven. ADR-0033's count moves to proven criteria. Rework counts criteria proven and later red.
7. **A job of concepts only** is accepted by review on its pull request, and held for the owner only in ADR-0046's four cases.

## Alternatives

- **Remove the job when its first pull request merges.** Breaks the code pull request, the test lock and the retry limits. Rejected.
- **Keep the job record and its proof.** The owner's choice is that the pull request is the history. Rejected.
- **Plan in an issue tracker.** The gate must trust the plan for scope, so the repository copy decides; a tracker may mirror it.

## Consequences

- ADR-0045 point 3 (a job is proven) and point 5 (waivers per job) are superseded; its "source" becomes "mandate". J-137 to J-146 read in mandates.
- New jobs under PRD-001, tests first: J-147 deliveries in the records, the plan item's life, `requires` met by delivery, records accepting delivered IDs; J-148 no job status or proof anywhere (graph.md, the console, ADR-0033's count, the measures); the locked tests that pin job proof change under ADR-0041, with the owner's yes to this ADR.

## Criteria

The rules of this decision that code checks, each with the tests that prove it (ADR-0045 point 6, J-143).

- ADR-0047-C1 A job is a plan item until its final pull request merges [test: tests/J-147/deliveries.test.ts "a job is delivered by its final pull request; its tests pull request alone does not deliver it"]
- ADR-0047-C2 Nothing records whether a job is proven [test: tests/J-148/no-job-proof.test.ts "the frontier holds jobs not yet delivered, and delivered jobs whose work no longer holds"]
