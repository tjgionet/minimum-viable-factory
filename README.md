# Minimum Viable Factory

A software factory, built to the [machines-that-learn](https://github.com/tjgionet/machines-that-learn) kit: you give it an outcome, it breaks the outcome into provable jobs, agents build and test them, and code decides what is done.

**Status: specification.** Nothing here runs yet. This repository holds the PRD and ADR graph the factory is built from. The kit says outcomes become provable jobs before any work starts (E1), so the spec comes first.

## What "minimum" means here

The kit defines its own minimum: the eleven questions in its [Quick Assessment](https://github.com/tjgionet/machines-that-learn/blob/main/kit/QUICK_ASSESSMENT.md). A workflow that gives a worrying answer to any of them can be fooled, steered, or not measured.

**The minimum viable factory is the smallest factory that builds software and answers all eleven questions safely, with evidence.** Version 1 ships when it does, and not before. Everything else the kit describes is deferred, and each deferral is a recorded decision ([ADR-0001](adr/ADR-0001-minimum-is-the-quick-assessment.md)), because the kit says a control may be off only with a recorded reason and owner (H2).

| # | Quick Assessment question | Safe answer | Built by |
|---|---|---|---|
| 1 | Is a task marked done only when checks pass? | Yes | [PRD-002](prd/PRD-002-code-decides-done.md) |
| 2 | Can the code-writing agent change the tests or CI that judge it? | No | [PRD-002](prd/PRD-002-code-decides-done.md) |
| 3 | Would a hardcoded stub pass the merge gate? | No | [PRD-002](prd/PRD-002-code-decides-done.md) |
| 4 | Can a model's approval alone merge, mark done, or grant access? | No | [PRD-002](prd/PRD-002-code-decides-done.md) |
| 5 | Does outside content reach agents unmarked? | No | [PRD-003](prd/PRD-003-cannot-be-steered.md) |
| 6 | Do agents hold credentials beyond their task, or is the control plane public? | No | [PRD-003](prd/PRD-003-cannot-be-steered.md) |
| 7 | Are packages an agent adds checked by code before merge? | Yes | [PRD-003](prd/PRD-003-cannot-be-steered.md) |
| 8 | Does each task rediscover what earlier tasks learned? | No | [PRD-004](prd/PRD-004-learns-and-can-be-replayed.md) |
| 9 | Can you see from records everything an agent was given and did? | Yes | [PRD-004](prd/PRD-004-learns-and-can-be-replayed.md) |
| 10 | Can you state last month's median lead time and cost per finished task? | Yes | [PRD-005](prd/PRD-005-measured-and-budgeted.md) |
| 11 | Do enterprise requirements reach every task as checks that must pass? | Yes | [PRD-006](prd/PRD-006-enterprise-requirements.md) |

And underneath all of it, the factory has to build software at all: [PRD-001](prd/PRD-001-outcome-to-proven-software.md). On top of it, the owner drives it from one page: [PRD-007](prd/PRD-007-owner-console.md).

## How it works, in one paragraph

You write an outcome. A product owner agent turns it into jobs with acceptance criteria. A testing agent writes tests for each job, and they are locked. The coordinator, which is code, picks the next job and hands one worker a small brief. The worker writes code and returns a patch; it never holds write access. The gate, which is code, refuses any patch that touches tests or CI, applies the rest to the job's branch, runs the checks, and records evidence. The proof query, which is code, decides whether the job is proven. A reviewer agent looks for reasons the proof is hollow and can block it. Only proven jobs merge. Everything runs on GitHub Actions in this repository, started only by you.

You drive it from a console: a page on GitHub Pages where you shape an outcome in a live conversation with the product owner agent, approve it, start it from GitHub's own Run page, watch the jobs get proven, and see what was delivered. A small serverless backend on AWS streams the conversation through Amazon Bedrock. The function that runs the model can't write anything, and the function that opens your pull request runs no model and cannot start runs or change `main` ([ADR-0013](adr/ADR-0013-owner-console-on-aws.md), [ADR-0014](adr/ADR-0014-approval-runs-a-deterministic-pusher.md)).

## Where things are

| Path | What it holds |
|---|---|
| [`AGENTS.md`](AGENTS.md) | Rules for any agent working in this repository, including the agents that build the factory. |
| [`graph.md`](graph.md) | The PRD and ADR graph: personas, outcomes, jobs, decisions, and the edges between them. |
| [`prd/`](prd/) | One file per outcome: its jobs and their acceptance criteria. |
| [`adr/`](adr/) | One file per architecture decision. |
| `infra/` | The AWS setup, as code: the console's backend, the agents' Bedrock role, the budget alert. Protected; deployed by the owner. |
| `console/` | The console page, published to GitHub Pages. |

## Cost

On a public repository, standard GitHub-hosted runners are free, with up to 20 concurrent jobs and 6 hours per job. The cost that limits this factory is model usage, billed per token through Amazon Bedrock on your AWS account. Every run has hard caps on calls and time, stops cleanly when it reaches one, and resumes from where it stopped ([ADR-0012](adr/ADR-0012-bedrock-through-oidc.md)). The console has a daily cap of its own, and an AWS Budgets alert backs up both ([ADR-0012](adr/ADR-0012-bedrock-through-oidc.md)). The console's Lambda functions, table, and function URLs should cost very little at one person's usage.

## Deviations from the kit

The kit says a control may be off only with a recorded reason and owner (H2). Every place this factory does less than the kit asks is listed here, with the decision that records it.

| Deviation | Kit | Recorded in |
|---|---|---|
| Version 1 leaves ten controls for later: parallel workers, follow-up rules, coverage-driven ranking, ensembles, variant search, retrieval scope, duplicate merging, batched escalations, mutation testing as a required check, and agent evaluation sets. | E2, E5, E6, E8, E9, E10, E11, E13, V4, V7 | [ADR-0001](adr/ADR-0001-minimum-is-the-quick-assessment.md) |
| When parallel workers are built, the next step is chosen once per wave, not after every result, and follow-up work starts at the next wave. Result-to-dispatch time is measured to show the cost. | E2 | [ADR-0018](adr/ADR-0018-parallel-workers-in-waves.md) |

## Setting it up

[`SETUP.md`](SETUP.md) walks through every key, credential, and permission in order, one action per step, and marks which steps need you and which a script does.

## Repository settings

Code in this repository cannot read these, so the owner sets them once, under Settings, before the factory first runs:

- **Actions, General, Fork pull request workflows:** require approval for all external contributors.
- **Actions, General, Workflow permissions:** read repository contents by default. Allow GitHub Actions to create pull requests, since the product owner's proposals arrive as pull requests.
- **Rules:** protect `main` and `factory-state` so only the owner and the gate can change them, and changes to `.github/`, `tests/`, `enterprise/`, and `adr/` need the owner's review.
- **Collaborators:** none with write access, unless you would trust them to start the factory.
- **Environments:** create `factory-agents`, limited to the `main` branch. Only jobs in it can assume the AWS role that reaches Bedrock (ADR-0012).
- **Pages:** publish from GitHub Actions, for the console.

## Built against

machines-that-learn kit, version 0.10.2 (commit `c7322f5`). Expectation IDs such as E1, V2, and H3 refer to that kit; its README glossary defines every term used here.
