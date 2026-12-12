# Graph

The PRD and ADR graph for the minimum viable factory. Edge meanings follow the machines-that-learn kit (SPEC section 2). Until the factory runs, this file is the graph; afterwards it is the human-readable view of the PRD and ADR graphs, and the exploration graph lives in `state/` (ADR-0011).

## Personas

| ID | Persona | Wants |
|---|---|---|
| P1 | Owner | To hand the factory an outcome and get software they can trust, without reviewing every line, within a budget they set. |
| P2 | Enterprise requirement owner | To write a requirement once and know every job meets it. |

## Outcomes

| ID | Outcome | Quick Assessment | Kit |
|---|---|---|---|
| [PRD-001](prd/PRD-001-outcome-to-proven-software.md) | An outcome becomes proven, merged software | precondition | E1, E3, E7 |
| [PRD-002](prd/PRD-002-code-decides-done.md) | Code decides what is done | 1, 2, 3, 4 | V1, V2, V3, V6 |
| [PRD-003](prd/PRD-003-cannot-be-steered.md) | Cannot be steered by content, strangers, or packages | 5, 6, 7 | H1, H2, H3, H4 |
| [PRD-004](prd/PRD-004-learns-and-can-be-replayed.md) | Learns as it goes, and every run can be replayed | 8, 9 | E4, E12 |
| [PRD-005](prd/PRD-005-measured-and-budgeted.md) | Measured and within budget | 10 | E7, WO1, WO2, WO4, WO5 |
| [PRD-006](prd/PRD-006-enterprise-requirements.md) | Enterprise requirements reach every job | 11 | E14 |

## Jobs

Status is a cache. Until the factory runs, a job is marked proven here only with a link to its passing check run (AGENTS.md, Bootstrapping).

| Job | Title | Requires | Constrained by | Status |
|---|---|---|---|---|
| J-303 | Only the owner can start anything | | ADR-0002 | open |
| J-304 | Credentials scoped to the job that needs them | J-303 | ADR-0002, ADR-0004 | open |
| J-201 | The proof query decides proven | | ADR-0011 | open |
| J-202 | Validators record evidence; reports are not evidence | J-201 | ADR-0004, ADR-0005 | open |
| J-203 | Tests are locked by path | J-202 | ADR-0004, ADR-0005 | open |
| J-205 | No model is the only thing between work and main | J-304, J-202 | ADR-0004 | open |
| J-204 | A hollow implementation fails the gate | J-203 | ADR-0005 | open |
| J-301 | Outside content reaches agents only as marked data | | ADR-0007 | open |
| J-302 | Each role has a tool allowlist | J-301 | ADR-0007 | open |
| J-401 | Workers write back facts | J-202 | ADR-0011 | open |
| J-403 | Every agent call leaves a complete trace | J-302 | ADR-0008 | open |
| J-501 | Runs stop at their caps and resume | J-201 | ADR-0006 | open |
| J-101 | Outcomes are files the owner commits | J-303 | ADR-0002 | open |
| J-102 | Product owner breaks an outcome into jobs | J-101, J-302 | ADR-0011 | open |
| J-103 | Reviewer checks criteria for what they leave out | J-102 | ADR-0005 | open |
| J-104 | Coordinator chooses the next intent by code | J-201, J-401 | ADR-0001, ADR-0011 | open |
| J-105 | One intent fits one claim | J-104, J-501 | ADR-0001 | open |
| J-402 | Facts reach later work; stale ones do not | J-104 | ADR-0011 | open |
| J-305 | Dependencies verified before merge | J-202 | ADR-0009 | open |
| J-601 | Requirements attach to every job by code | J-201 | ADR-0010 | open |
| J-602 | Inherited requirements are part of proof | J-601 | ADR-0010 | open |
| J-603 | Two requirements ship with version 1 | J-602, J-305 | ADR-0009, ADR-0010 | open |
| J-404 | A run can be replayed from its records | J-403 | ADR-0008 | open |
| J-502 | Outcomes are computed, not estimated | J-201, J-501 | ADR-0006 | open |
| J-503 | Escalations reach the owner | J-104 | ADR-0002 | open |
| J-106 | A first real outcome is proven end to end | every other job | all | open |

The table is in build order. The first block (J-303 to J-204) is what makes the factory safe to run at all: the stop-ship questions come first (ADR-0001). The core loop comes next, then learning, dependencies, enterprise requirements, and measures. J-106 is version 1's acceptance test.

## Decisions

| ADR | Decision | Status |
|---|---|---|
| [ADR-0001](adr/ADR-0001-minimum-is-the-quick-assessment.md) | The minimum is the kit's Quick Assessment; deferrals recorded | Proposed |
| [ADR-0002](adr/ADR-0002-github-actions-owner-only.md) | GitHub Actions in this repository, started only by its owner | Proposed |
| [ADR-0003](adr/ADR-0003-graph-as-files.md) | Graph as append-only files on a state branch; proof is code | Superseded by ADR-0011 |
| [ADR-0004](adr/ADR-0004-workers-return-patches.md) | Workers return patches; only the gate writes | Accepted |
| [ADR-0005](adr/ADR-0005-locked-tests-and-required-checks.md) | Tests locked by path; required checks for version 1 | Proposed |
| [ADR-0006](adr/ADR-0006-budgets-and-model-access.md) | Hard budgets; agents through pinned Claude Code | Proposed |
| [ADR-0007](adr/ADR-0007-untrusted-input-and-tool-allowlist.md) | Outside content is data; tool allowlist per role | Proposed |
| [ADR-0008](adr/ADR-0008-traces.md) | Every agent run leaves a trace written by code | Proposed |
| [ADR-0009](adr/ADR-0009-dependencies-verified.md) | Dependencies verified by code; TypeScript and npm first | Accepted |
| [ADR-0010](adr/ADR-0010-enterprise-requirements.md) | Enterprise requirements in one owned folder, attached to every job | Proposed |
| [ADR-0011](adr/ADR-0011-factory-in-typescript.md) | The factory is written in TypeScript; graph stays as files | Accepted |

Edges: ADR-0011 `supersedes` ADR-0003.

## Version 1 is done when

1. J-106 is proven: one real outcome, built and proven end to end by the factory.
2. The owner has answered all eleven Quick Assessment questions safely, with evidence, in `assessment/quick-assessment-v1.md`.
