# Graph

The PRD and ADR graph for the minimum viable factory. Edge meanings follow the machines-that-learn kit (SPEC section 2). Until the factory runs, this file is the graph; afterwards it is the human-readable view of the PRD and ADR graphs, and the exploration graph lives in `state/` (ADR-0017), until the graphs move to an AWS data store after version 1.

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
| [PRD-007](prd/PRD-007-owner-console.md) | The owner drives the factory from one page | adds no new authority | V6, H1, H3, E7, E12 |

## Jobs

Status is a cache. Until the factory runs, a job is marked proven here only with a link to its passing check run (AGENTS.md, Bootstrapping).

| Job | Title | Requires | Constrained by | Status |
|---|---|---|---|---|
| J-303 | Only the owner can start anything | | ADR-0002 | proven ([CI run](https://github.com/tjgionet/minimum-viable-factory/actions/runs/49122147113/job/151105654053), [#2](https://github.com/tjgionet/minimum-viable-factory/pull/2), [#3](https://github.com/tjgionet/minimum-viable-factory/pull/3)) |
| J-304 | Credentials scoped to the job that needs them | J-303 | ADR-0002, ADR-0004 | open |
| J-306 | The agent access stack exists; only agent jobs on main can use it | J-304 | ADR-0012, ADR-0013, ADR-0015, ADR-0019 | open |
| J-201 | The proof query decides proven | | ADR-0017 | open |
| J-202 | Validators record evidence; reports are not evidence | J-201 | ADR-0004, ADR-0005 | open |
| J-203 | Tests are locked by path | J-202 | ADR-0004, ADR-0005 | open |
| J-205 | No model is the only thing between work and main | J-304, J-202 | ADR-0004 | open |
| J-204 | A hollow implementation fails the gate | J-203 | ADR-0005 | open |
| J-301 | Outside content reaches agents only as marked data | J-306 | ADR-0007 | open |
| J-302 | Each role has a tool allowlist | J-301 | ADR-0007 | open |
| J-401 | Workers write back facts | J-202 | ADR-0017 | open |
| J-403 | Every agent call leaves a complete trace | J-302 | ADR-0008 | open |
| J-501 | Runs stop at their caps and resume | J-201 | ADR-0012 | open |
| J-101 | Outcomes are files the owner commits | J-303 | ADR-0002 | open |
| J-102 | Product owner breaks an outcome into jobs | J-101, J-302 | ADR-0017 | open |
| J-103 | Reviewer checks criteria for what they leave out | J-102 | ADR-0005 | open |
| J-104 | Coordinator chooses the next intent by code | J-201, J-401 | ADR-0001, ADR-0017 | open |
| J-105 | One intent fits one claim | J-104, J-501 | ADR-0001 | open |
| J-402 | Facts reach later work; stale ones do not | J-104 | ADR-0017 | open |
| J-305 | Dependencies verified before merge | J-202 | ADR-0009 | open |
| J-601 | Requirements attach to every job by code | J-201 | ADR-0016 | open |
| J-602 | Inherited requirements are part of proof | J-601 | ADR-0016 | open |
| J-603 | Three requirements ship with version 1 | J-602, J-305 | ADR-0009, ADR-0016 | open |
| J-404 | A run can be replayed from its records | J-403 | ADR-0008 | open |
| J-502 | Outcomes are computed, not estimated | J-201, J-501 | ADR-0012 | open |
| J-503 | Escalations reach the owner | J-104 | ADR-0002, ADR-0015 | open |
| J-700 | The console stack exists; each function holds only what it needs | J-306 | ADR-0013, ADR-0014, ADR-0015, ADR-0019 | open |
| J-701 | Only the owner can sign in | J-700 | ADR-0013, ADR-0015 | open |
| J-702 | The product owner conversation is live and can only draft | J-701, J-102 | ADR-0012, ADR-0013 | open |
| J-703 | Approval opens a pull request through deterministic code | J-702, J-101 | ADR-0014 | open |
| J-704 | Run links to GitHub's own Run page | J-701 | ADR-0002, ADR-0014 | open |
| J-705 | The page shows the factory's status from its records | J-701, J-403, J-502 | ADR-0013 | open |
| J-706 | The result is presented when an outcome is proven | J-705 | ADR-0013 | open |
| J-707 | Console spend is capped and every call is traced | J-702 | ADR-0012, ADR-0013 | open |
| J-106 | A first real outcome is proven end to end | every other job | all | open |

The table is in build order. The first block (J-303 to J-204) is what makes the factory safe to run at all: the stop-ship questions come first (ADR-0001). J-306 creates the AWS access the agents need, so it comes before the first job that calls a model (J-301). The core loop comes next, then learning, dependencies, enterprise requirements, and measures. The console (J-701 to J-707) comes after the core, so it drives a factory that already works. J-106 is version 1's acceptance test, and the first outcome it proves is shaped, approved, and started from the console.

## Decisions

| ADR | Decision | Status |
|---|---|---|
| [ADR-0001](adr/ADR-0001-minimum-is-the-quick-assessment.md) | The minimum is the kit's Quick Assessment; deferrals recorded | Accepted |
| [ADR-0002](adr/ADR-0002-github-actions-owner-only.md) | GitHub Actions in this repository, started only by its owner | Accepted |
| [ADR-0003](adr/ADR-0003-graph-as-files.md) | Graph as append-only files on a state branch; proof is code | Superseded by ADR-0011 |
| [ADR-0004](adr/ADR-0004-workers-return-patches.md) | Workers return patches; only the gate writes | Accepted |
| [ADR-0005](adr/ADR-0005-locked-tests-and-required-checks.md) | Tests locked by path; required checks for version 1 | Accepted |
| [ADR-0006](adr/ADR-0006-budgets-and-model-access.md) | Hard budgets; agents through pinned Claude Code | Superseded by ADR-0012 |
| [ADR-0007](adr/ADR-0007-untrusted-input-and-tool-allowlist.md) | Outside content is data; tool allowlist per role | Accepted |
| [ADR-0008](adr/ADR-0008-traces.md) | Every agent run leaves a trace written by code | Accepted |
| [ADR-0009](adr/ADR-0009-dependencies-verified.md) | Dependencies verified by code; TypeScript and npm first | Accepted |
| [ADR-0010](adr/ADR-0010-enterprise-requirements.md) | Enterprise requirements in one owned folder, attached to every job | Superseded by ADR-0016 |
| [ADR-0011](adr/ADR-0011-factory-in-typescript.md) | The factory is written in TypeScript; graph stays as files | Superseded by ADR-0017 |
| [ADR-0012](adr/ADR-0012-bedrock-through-oidc.md) | Agents reach Claude through Bedrock with no stored secret; budgets unchanged | Accepted |
| [ADR-0013](adr/ADR-0013-owner-console-on-aws.md) | Owner console: GitHub Pages and a serverless AWS backend | Accepted |
| [ADR-0014](adr/ADR-0014-approval-runs-a-deterministic-pusher.md) | Approval runs a deterministic pusher, never an agent; Run is GitHub's own page | Accepted |
| [ADR-0015](adr/ADR-0015-auth-failures-explain-themselves.md) | Auth and provisioning failures logged with their reason, in CloudWatch, from the first deploy | Accepted; partly superseded by ADR-0020 |
| [ADR-0016](adr/ADR-0016-enterprise-requirements-v1-three.md) | Enterprise requirements attach to every job; three in v1, including source-and-identity access | Accepted |
| [ADR-0017](adr/ADR-0017-graph-store-moves-to-aws.md) | Graph behind one storage interface; files in v1, an AWS data store after | Accepted |
| [ADR-0018](adr/ADR-0018-parallel-workers-in-waves.md) | When parallel workers are built, they run in waves on Actions; per-wave re-ranking is a recorded deviation | Accepted (plan, after version 1) |
| [ADR-0019](adr/ADR-0019-infrastructure-as-plain-typescript.md) | Infrastructure as CloudFormation from plain TypeScript; setup and deploy by owner-run scripts | Accepted |
| [ADR-0020](adr/ADR-0020-subject-logged-on-success.md) | CloudTrail records the GitHub subject only on a successful role assumption; supersedes ADR-0015's claim about failures | Accepted |

Edges: ADR-0011 `supersedes` ADR-0003. ADR-0012 `supersedes` ADR-0006. ADR-0014 narrows ADR-0013: `pusher` opens pull requests only. ADR-0016 `supersedes` ADR-0010. ADR-0017 `supersedes` ADR-0011. ADR-0019 changes the tooling named in ADR-0013 and ADR-0015, and nothing else in them. ADR-0020 `supersedes` the failed-role-assumption subject claim in ADR-0015, and nothing else in it.

## Version 1 is done when

1. J-106 is proven: one real outcome, built and proven end to end by the factory.
2. The owner has answered all eleven Quick Assessment questions safely, with evidence, in `assessment/quick-assessment-v1.md`.
3. PRD-007 is proven: the owner can shape, approve, start, watch, and receive that outcome from the console (ADR-0013).
