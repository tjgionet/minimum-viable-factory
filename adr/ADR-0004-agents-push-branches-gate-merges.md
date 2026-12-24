# ADR-0004: Agents push branches; only the gate merges to main

Status: Accepted by the owner, 2026-12-14. Replaces the 2026-12-12 decision that workers only return patches.

Fixes: who merges agents' work to main

Kit lineage: [SPEC §9 (H3), §10 (V6)](https://github.com/tjgionet/machines-that-learn/blob/main/kit/SPEC.md), [PRD-000](../prd/PRD-000-kit-lineage.md).

## Context

The kit says credentials that can merge to main or change gates are held only by the merge gate, never by a worker (H3), and that an LLM is never the only thing between work and the main branch (V6). The owner's decision is that work the gate has passed merges without a person merging it.

## Decision

1. Agents may create branches and open pull requests. An agent's token can write to branches only. `main` is protected by a ruleset under which no identity can push to it or merge into it except the gate.
2. The gate runs in a separate job with no model. It refuses any change that touches a path the agent's role may not change, or that changes a dependency without passing ADR-0009. Otherwise it runs every required check, records evidence, and merges to `main` only if the job is proven.
3. The reviewer runs with the model credential and no write access, and returns a structured verdict. A challenge blocks proof; an approval proves nothing by itself.
4. Outcomes are the one exception: the owner approves them before the gate sees them (ADR-0014). Nothing else waits for a person.

## Consequences

- An agent can push any content to a branch. It cannot change `main`, so the gate's checks, and the tests of the gate itself (ADR-0005's canary), are the only protection between an agent and `main`.
- This departs from the kit's human role, which "verifies criteria no code can check" (SPEC §1), for acceptance criteria the product owner agent writes. The owner accepted that on 2026-12-14; outcomes are still approved by them.

## Criteria

The rules of this decision that code checks, each with the tests that prove it (ADR-0045 point 6, J-143).

- ADR-0004-C1 Credentials scoped to the job that needs them [test: tests/J-304/credentials.test.ts "the split ADR-0004 asks for passes: the agent job reads, the gate job writes and holds no credential"]
- ADR-0004-C2 Validators record evidence; reports are not evidence [test: tests/J-202/evidence.test.ts "a worker's report alone records no evidence"]
- ADR-0004-C3 Tests are locked by path [test: tests/J-203/locked-paths.test.ts "deleting a locked test is refused"]
- ADR-0004-C4 No model is the only thing between work and main [test: tests/J-205/no-model-writes.test.ts "the gate split passes: a read-only model job, and a separate writing job with no model access"]
- ADR-0004-C5 Every agent workflow run leaves a run record, and a product's outcomes are computed from them [test: tests/J-124/run-ledger.test.ts "jobs get their creation time from the product owner's work, and outcomes count the runs' cost"]
