# ADR-0026: A design reviewer reads a proven UI job's screenshots; what it finds waits for the owner

Status: Accepted by the owner, 2026-12-20.

Fixes: how a proven ui job's design is reviewed

Kit lineage: [SPEC E1, V5, section 6 (review and human checks)](https://github.com/tjgionet/machines-that-learn/blob/main/kit/SPEC.md), [PRD-001 J-103](../prd/PRD-001-outcome-to-proven-software.md), [ADR-0004](ADR-0004-agents-push-branches-gate-merges.md), [ADR-0024](ADR-0024-products-with-a-ui-are-tested-in-a-browser.md), [ADR-0025](ADR-0025-review-rounds-are-limited-then-the-owner-decides.md).

## Context

ADR-0024 has every browser test run leave screenshots, so the owner can see the design as it is built, and names a later step: a design reviewer that reads them. The browser tests check what the criteria say: a target's size, that a mark appears, that a result is announced. They cannot judge what no criterion says, such as whether a young child can tell X from O at a glance, whether the result reads as a celebration or a scolding, or whether the colours clash. On Tic Tac Toe (2026-12-19/20), the owner looked at the screenshots by hand after each job.

ADR-0025 showed two things a reviewer must not do: challenge a job without end, and challenge a job that is already proven, which left J-1 stuck until the owner stepped in.

## Decision

1. **The design reviewer reads only a proven UI job, once per proof.** After the gate records a job's evidence from a passing run, the reviewer reads the screenshots that run uploaded. It reads them with the job's criteria and the outcome's personas. A job is read again only when new evidence is recorded for it. There are no rounds.
2. **Everything it reads is data.** The screenshots, criteria and personas reach the model as marked data, never as instructions. Each job gets one metered call under the run's caps.
3. **What it finds is a design finding, recorded in the product's records, and it never makes a job unproven.** A design finding does not block the frontier and does not reopen the job's tests, which are locked (ADR-0005).
4. **Each finding waits for the owner.** The owner dismisses it with a reason, or turns it into new work: an outcome or a PRD revision that the owner approves, as any new work is. Nothing dismisses or acts on a finding for the owner.
5. **The owner starts it.** It runs as a workflow the owner starts, like the criteria reviewer, so its spend is the owner's choice.

## Where this departs from the kit

The kit's reviewer challenges a proof, and an open challenge blocks it (SPEC section 2, section 6 "review"). For what only a person can judge, such as visual layout, the kit's answer is a `human` check on a list of human-verified jobs (section 6). This ADR does neither: a design finding never blocks proof, and no human check is required. The reason is ADR-0025's lesson: a proven job's tests are locked, so nothing inside the job can close a blocking finding, and a required human check on every UI job would be a merge check the gate cannot record by code (ADR-0004). The kit's intent, that what tests cannot judge is still looked at and decided by a person, is kept: every finding waits for the owner.

## Alternatives

- **Review the code pull request before the gate merges it.** That makes a model's judgement of taste a merge check. Rejected: the gate merges on recorded checks (ADR-0004).
- **Design findings make the job unproven, like criteria challenges.** A proven job's tests are locked, so nothing could close such a finding inside the job. It would be J-1 under ADR-0025 again. Rejected.
- **The kit's way: a required `human` check on each UI job.** The owner signs off each job's look before it is proven. Faithful to the kit, but it puts the owner in every job's path again, and the gate merges before the look is judged. Kept as the fallback if findings are ignored in practice.
- **Only the owner looks at the screenshots.** That is the case today, and it works, but it relies on the owner having time on every job. The reviewer adds a second pair of eyes, and the owner still decides.

## Consequences

- The reviewer needs a model that reads images. The pinned Sonnet model does, through the same Converse call (ADR-0012, ADR-0017).
- The reviewer reads the screenshots from the product's CI artifact for the run named in the evidence. An artifact that has expired, or a run with no screenshots, is a refusal, not a pass.
- Findings appear with the waiting challenges in the Product records workflow and the console, and the owner acts on them in the same way.
- New jobs are needed to build it, under PRD-001, once this ADR is accepted.

## Criteria

The rules of this decision that code checks, each with the tests that prove it (ADR-0045 point 6, J-143).

- ADR-0026-C1 A design reviewer reads a proven UI job's screenshots [test: tests/J-109/design-run.test.ts "reviews each proven job with its own screenshots, one call each, and skips one with none"]
- ADR-0026-C2 Design findings are merged, by code then by a reporter [test: tests/J-110/merge-run.test.ts "the gate merges in one commit: code's exact merge, then the reporter's groups, checked again"]
- ADR-0026-C3 Stale evidence and work built on unproven jobs are flagged [test: tests/J-112/stale-findings.test.ts "after a change to src/, a finding on a job anchored at src/ is stale and one on a job anchored elsewhere is not"]
- ADR-0026-C4 The design reviewer gets a brief, an index of screenshots, and scoped retrieval [test: tests/J-121/retrieval-review.test.ts "views the screenshots it asks for, then records findings that cite them"]
