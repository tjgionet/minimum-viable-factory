# Minimum Viable Factory

A software factory, built to the [machines-that-learn](https://github.com/tjgionet/machines-that-learn) kit: you give it an outcome, it breaks the outcome into criteria and the jobs that pursue them, agents build and test them, and code decides what is done.

**Status: running.** The factory has built two products, each in its own repository: [tictactoe](https://github.com/tjgionet/tictactoe), v1 to v8, and [Pong](https://github.com/tjgionet/pong), which you can [play](https://tjgionet.github.io/pong/). This repository holds the factory's code and the PRD and ADR graph it is built from; [`graph.md`](graph.md) lists what is delivered and what is open.

## What "minimum" means here

The kit defines its own minimum: the eleven questions in its [Quick Assessment](https://github.com/tjgionet/machines-that-learn/blob/main/kit/QUICK_ASSESSMENT.md). A workflow that gives a worrying answer to any of them can be fooled, steered, or not measured.

**The minimum viable factory is the smallest factory that builds software and answers all eleven questions safely, with evidence.** Version 1 ships when it does, and not before. Everything else the kit describes is deferred, and each deferral is a recorded decision (PRD-001), because the kit says a control may be off only with a recorded reason and owner (H2).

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

You write an outcome. A product owner agent turns it into jobs with acceptance criteria. A testing agent writes tests for each job, and they are locked. The coordinator, which is code, picks the next jobs, up to three at a time for one product, and hands each to a worker with a small brief. The worker writes code and returns a patch; it never holds write access. The gate, which is code, refuses any patch that touches tests or CI, applies the rest to the job's branch, runs the checks, and records evidence. The proof query, which is code, decides whether each criterion the job pursues is proven: each has exactly one test. A reviewer agent looks for reasons the proof is hollow and can block it. The gate merges a job's code only when its checks and `proof` pass. Everything runs on GitHub Actions in this repository. Once you approve an outcome its runs start by themselves, up to the product's monthly budget, and you can stop them at any time ([ADR-0053](adr/ADR-0053-an-approved-outcome-starts-its-own-runs.md)). Nobody else can start one.

You drive it from a console: one page, served by a small serverless function on AWS, where you shape an outcome in a live conversation with the product owner agent, approve it, watch the jobs move, answer what waits for you, and see what was delivered. The function that streams the conversation through Amazon Bedrock can't write anything. A separate function opens your pull request on approval, runs no model, and cannot start runs or change `main` ([ADR-0021](adr/ADR-0021-one-front-door-for-the-product-owner-interface.md), [ADR-0014](adr/ADR-0014-changes-reach-main-through-the-gate.md)).

## Where things are

| Path | What it holds |
|---|---|
| [`AGENTS.md`](AGENTS.md) | Rules for any agent working in this repository, including the agents that build the factory. |
| [`graph.md`](graph.md) | The factory's own PRD and ADR graph: personas, outcomes, jobs, decisions, and the edges between them. Each product the factory builds keeps its graph in its own repository ([ADR-0022](adr/ADR-0022-each-product-has-its-own-repository.md)). |
| [`prd/`](prd/) | One file per outcome: its jobs and their acceptance criteria. |
| [`adr/`](adr/) | One file per architecture decision. |
| `infra/` | The AWS setup, as code: CloudFormation generated by plain TypeScript, and the owner-run setup and deploy scripts. Protected; run by the owner. |
| `src/console/` | The console page, served by the front door function. |

## Cost

On a public repository, standard GitHub-hosted runners are free, with up to 20 concurrent jobs and 6 hours per job. The cost that limits this factory is model usage, billed per token through Amazon Bedrock on your AWS account. Every run has hard caps on calls and time, stops cleanly when it reaches one, and resumes from where it stopped ([ADR-0012](adr/ADR-0012-bedrock-through-oidc.md)). The console has a daily cap of its own, and an AWS Budgets alert backs up both ([ADR-0012](adr/ADR-0012-bedrock-through-oidc.md)). The console's Lambda functions, table, and function URLs should cost very little at one person's usage.

## Deviations from the kit

The kit says a control may be off only with a recorded reason and owner (H2). Every place this factory does less than the kit asks is listed here, with the decision that records it.

| Deviation | Kit | Recorded in |
|---|---|---|
| Version 1 leaves eight controls for later: coverage-driven ranking, ensembles, retrieval scope, duplicate merging, batched escalations, mutation testing as a required check, agent evaluation sets, and static analysis and proof review for product jobs. | E5, E8, E9, E11, E13, V1, V4, V5, V7 | [PRD-001](prd/PRD-001-outcome-to-proven-software.md) |
| Up to three jobs of one product are built at the same time ([ADR-0054](adr/ADR-0054-independent-work-runs-at-the-same-time-and-merges-one-at-a-time.md)), and the next step is chosen once per wave, not after every result, and follow-up work starts at the next wave. Result-to-dispatch time is measured to show the cost. | E2 | [PRD-001](prd/PRD-001-outcome-to-proven-software.md) |

## Setting it up

[`SETUP.md`](SETUP.md) walks through every key, credential, and permission in order, one action per step, and marks which steps need you and which a script does.

## Repository settings

Code in this repository cannot read these, so the owner sets them once, under Settings, before the factory first runs:

- **Actions, General, Fork pull request workflows:** require approval for all external contributors.
- **Actions, General, Workflow permissions:** read repository contents by default. Allow GitHub Actions to create pull requests, since the product owner's proposals arrive as pull requests.
- **Rules:** protect `main` and `factory-state` so only the owner and the gate can change them, and changes to `.github/`, `tests/`, `enterprise/`, and `adr/` need the owner's review.
- **Collaborators:** none with write access, unless you would trust them to start the factory.
- **Environments:** create `factory-agents`, limited to the `main` branch. Only jobs in it can assume the AWS role that reaches Bedrock (ADR-0012).

## Built against

machines-that-learn kit, version 0.21.1 (release [v0.21.1](https://github.com/tjgionet/machines-that-learn/releases/tag/v0.21.1)), except kinds of proof ([ADR-0050](adr/ADR-0050-unproven-work-comes-back-each-time-another-way.md)). Expectation IDs such as E1, V2, and H3 refer to that kit; its README glossary defines every term used here.
