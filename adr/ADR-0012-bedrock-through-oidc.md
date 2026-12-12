# ADR-0012: Agents reach Claude through Amazon Bedrock, with no stored secret

Status: Proposed. Direction chosen by the owner on 2026-12-12 (Bedrock, on AWS); the details below are proposed. Supersedes ADR-0006 once accepted.

This restates ADR-0006 with one change: model access goes through Amazon Bedrock under short-lived AWS credentials, instead of a Claude subscription token stored as a repository secret. The budgets in ADR-0006 stand as accepted.

## Context

The owner chose AWS for the factory's minimum version, with Bedrock for model access, for both the factory and its console (ADR-0013). The kit asks that credentials are scoped to the task and expire with it (H3), that secrets never sit where agents can read them, and that model versions are pinned (V7). It also requires caps on every run (E7).

## Decision

1. **No long-lived secret.** Agent jobs get AWS credentials through GitHub's OpenID Connect (OIDC): the job asks GitHub for a signed identity token, and AWS exchanges it for credentials that expire within the hour. Nothing model-related is stored in the repository's secrets.
2. **A role that can do one thing.** The IAM role agent jobs assume allows `bedrock:InvokeModel` and `bedrock:InvokeModelWithResponseStream` on the pinned model or inference profile identifiers only. Nothing else in the AWS account.
3. **Only this repository's agent jobs can assume it.** The role's trust policy accepts a token only when its subject is this repository running in a GitHub environment named `factory-agents`, and that environment is limited to the `main` branch. A fork, another branch, or another repository cannot assume it.
4. **`id-token: write` is not write access.** Agent jobs need the `id-token: write` permission to request the OIDC token. The workflow consistency check allows it on agent jobs only, and still fails if any job holding it also has `contents`, `pull-requests`, `issues`, or `actions` write (ADR-0004).
5. **Pinned.** Claude Code is pinned to an exact version and runs with `CLAUDE_CODE_USE_BEDROCK=1`. Each role's model is a pinned Bedrock model or inference profile identifier, never an alias that can move.
6. **Budgets, as accepted in ADR-0006.** Each run is capped at 40 model calls and 30 minutes by default, both repository variables. At a cap the run stops, records why, and resumes next time. Cost per proven job is computed from Bedrock's reported token usage and shown every run.
7. **An account-level backstop.** An AWS Budgets alert on Bedrock spend emails the owner at a monthly amount the owner sets. The per-run caps are the control; the alert catches anything they miss.

## Consequences

- Model usage is billed per token through the owner's AWS account, not drawn from a Claude subscription.
- Cost is visible in two places that should agree: the factory's own per-run figures and the AWS bill.
- The AWS setup (role, trust policy, budget alert) is infrastructure code in `infra/`, a protected path, deployed by the owner (ADR-0013).
