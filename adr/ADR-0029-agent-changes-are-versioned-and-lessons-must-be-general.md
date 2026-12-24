# ADR-0029: An agent's version is recorded on all its work; a lesson in a prompt must hold for any product of its kind

Status: Accepted by the owner, 2026-12-20.

Fixes: how agent changes are versioned and what a prompt lesson may say

Kit lineage: [SPEC section 6 V7, section 5 (facts)](https://github.com/tjgionet/machines-that-learn/blob/main/kit/SPEC.md), [PRD-001 deferrals](../prd/PRD-001-outcome-to-proven-software.md), [ADR-0012](ADR-0012-bedrock-through-oidc.md), [ADR-0017](ADR-0017-sonnet-4-6-until-5x-opens.md).

## Context

The kit treats every model, prompt, tool or setting change as a new agent version, evaluated before it takes work (V7). PRD-001 defers evaluation sets, and says that agent versions are instead pinned and recorded on every claim. They are pinned: each role calls one pinned model. They are recorded nowhere: no build, review or revision records the instructions or tool settings it ran with.

While building Tic Tac Toe, the implementer's instructions gained six lessons, and tool use became strict. Each change fixed a real failure, but nothing records which version built which job. Some of the lessons are know-how about browser products in general, such as how to strip types and how to ignore input. Product-specific facts, by contrast, would belong in the product's own repository, where the kit's facts, with their staleness checks, can keep them current.

## Decision

1. **An agent's version is one hash.** It is the SHA-256 of its role, its pinned model, its instructions and its tool definitions.
2. **Every model call's work records that version.** A build's pull requests and evidence, a review's challenges and a revision's patch each carry it, so a later evaluation can find what each version did.
3. **A change to an agent's instructions or tools is its own pull request.** It changes nothing else. It names the failure that led to it, with a link to the run, and adds a test that the instructions say what the lesson says.
4. **A lesson in a prompt must hold for any product of its kind.** It is stated in general terms, such as "a browser product". Know-how about one product goes to that product's repository instead.

## Alternatives

- **Evaluation sets now (full V7).** Rejected for now: the factory has six proven product jobs, too few to build a fixed evaluation set from. Recording versions now is what lets that set be built later.
- **No lessons in prompts, only facts.** Facts are not built yet (retrieval is deferred, E11). Rejected until they are.

## Consequences

- PRD-001's deferral row for V7 becomes true once this is built.
- The factory's records grow by one field per piece of work.

## Criteria

The rules of this decision that code checks, each with the tests that prove it (ADR-0045 point 6, J-143).

- ADR-0029-C1 Every agent's work records its version [test: tests/J-107/agent-work-gate.test.ts "the gate records an agent's work with the version it computes, in the product's records"]
- ADR-0029-C2 Design findings are merged, by code then by a reporter [test: tests/J-110/merge-run.test.ts "the gate merges in one commit: code's exact merge, then the reporter's groups, checked again"]
- ADR-0029-C3 The test writer and the implementer get a brief, an index and scoped retrieval [test: tests/J-113/brief.test.ts "the scope is the job's anchors, the anchors of the jobs it requires, every test, and the package files"]
- ADR-0029-C4 A refused attempt leaves a fact, and the next attempt at the job reads it [test: tests/J-117/brief-fact.test.ts "the implementer's brief shows the latest refused attempt's failures and diff, marked, after the job's brief"]
- ADR-0029-C5 A proposal refused for an undecided pair gets one more answer [test: tests/J-131/pair-retry.test.ts "an undecided pair, then a named one: accepted after two answers, and the second prompt shows the refusal"]
- ADR-0029-C6 The agents work in criteria by source [test: tests/J-139/agents-by-source.test.ts "a new-shape product gets its criteria once, by source, and jobs that pursue them"]
