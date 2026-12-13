# ADR-0018: When parallel workers are built, they run in waves on GitHub Actions, a recorded deviation from the kit's event-driven loop

Status: Accepted by the owner, 2026-12-13, as the plan for parallel workers. Version 1 still runs one worker at a time (ADR-0001). This ADR takes effect when parallel workers (E6) are built.

## Context

The kit's coordinator loop is event-driven: every write to the graphs wakes the coordinator, so each result can change the next step, and a new fact can trigger follow-up work at once (kit SPEC section 3, E2). Parallel work runs on one branch per worker, with no two live claims on overlapping anchors, and merges are gated (kit SPEC section 4, E6).

The factory runs on GitHub Actions (ADR-0002). Actions can fan one job out into many parallel jobs, each on its own fresh machine, up to 20 at once on the Free plan, for up to 6 hours each. It has no process that stays up between runs to be woken by each write.

## Decision

1. **A run is a wave.**
    1. The coordinator job, which is code, computes the frontier and ranks it.
    2. It picks a batch of intents whose anchors do not overlap each other or any live claim (E6), up to the wave size.
    3. Worker jobs run the batch in parallel, one per intent, each on its own branch created from `main` when the claim is made (kit SPEC section 4, rule 1), returning a patch (ADR-0004).
    4. The gate job takes the patches one at a time: it checks, proves, and merges each one, so the graph still has a single writer (ADR-0017).
2. **Ensembles fit the same shape.** Sibling attempts on a hard job (E9) go in the same wave, each with its own branch and budget share. The first proven sibling merges, and the gate releases the others.
3. **Wave size is a variable**, default 3. It is never more than the Bedrock token quota allows for the pinned models, so workers are not throttled mid-task. The per-run caps (ADR-0012) apply to the whole wave.
4. **Deviation from the kit, recorded here as H2 requires.** The kit re-ranks after every result. Here the next step is chosen once per wave, so:
    1. a result that finishes early waits for the slowest worker in its wave before it can change what runs next;
    2. follow-up work triggered by a new fact (E2) is created at the start of the next wave, not at once;
    3. a merge conflict or failed merge returns its intent to the frontier for the next wave.

    Owner: the repository owner. Reason: keeping the factory on GitHub Actions with no always-on service, which keeps it minimal and inside the owner-only lockdown (ADR-0002).
5. **The deviation is measured, not assumed.** The kit's measure for E2, result-to-dispatch time, is computed every run (PRD-005) and reported next to wave size and wave duration. Waves are capped at the run's time limit, so no result waits longer than one run.
6. **When to leave waves.** Revisit with a new ADR when any of these appears:
    - the median result-to-dispatch time stays above half the median job lead time;
    - the kit's signs of a gap for E2 show up (kit SPEC section 12);
    - jobs need workers running longer than 6 hours;
    - more workers are needed than Actions allows at once.

    The likely successor is an event-driven coordinator in AWS, such as AWS Step Functions with ECS or Amazon Bedrock AgentCore Runtime, alongside the AWS data store (ADR-0017).

## Consequences

- Parallel workers need no new platform: the coordinator, workers, and gate stay GitHub Actions jobs, and the guarantees in ADR-0002 and ADR-0004 hold unchanged.
- Throughput is lower than a fully event-driven loop, and the gap is visible in the run summary, so the owner can see when it starts to matter.
