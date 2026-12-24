# ADR-0012: Agents reach Claude through Amazon Bedrock, with no stored secret

Status: Accepted by the owner, 2026-12-12.

Fixes: how agents reach the model

Kit lineage: [SPEC §9 (H3), §8 (E7), §6 (V7)](https://github.com/tjgionet/machines-that-learn/blob/main/kit/SPEC.md), [PRD-000](../prd/PRD-000-kit-lineage.md).

Model access goes through Amazon Bedrock under short-lived AWS credentials, not a Claude subscription token stored as a repository secret.

## Context

The owner chose AWS for the factory's minimum version, with Bedrock for model access, for both the factory and its console (ADR-0021). The kit asks that credentials are scoped to the task and expire with it (H3), that secrets never sit where agents can read them, that model versions are pinned (V7), and that every run is capped (E7).

## Decision

1. **No long-lived secret.** Agent jobs get AWS credentials through GitHub's OpenID Connect (OIDC), and the credentials expire within the hour. Nothing model-related is stored in the repository's secrets.
2. **A role that can do one thing.** The role agent jobs assume can invoke the pinned models and inference profiles and nothing else in the account.
3. **Only this repository's agent jobs can assume it.** The trust policy admits one exact subject: this repository, running in the `factory-agents` environment, which is limited to `main`. A fork, another branch, or another repository cannot assume it.
4. **Write access is split by job.** An agent job that requests the OIDC token may write to branches (ADR-0004), and nothing else: no merge right, no write to `main`, no write to Actions, rulesets, or settings. The consistency check enforces this.
5. **Pinned.** Claude Code is pinned to an exact version and each role's model is a pinned identifier, never an alias that can move (V7).
6. **Budgets.** Each run is capped by repository variables. At a cap the run stops, records why, and resumes next time. Cost per proven job is computed from Bedrock's reported usage.
7. **An account-level backstop.** An AWS Budgets alert on Bedrock spend emails the owner. The per-run caps are the control; the alert catches anything they miss.

## Consequences

- Model usage is billed per token through the owner's AWS account, not drawn from a Claude subscription.
- Cost is visible in two places that should agree: the factory's own per-run figures and the AWS bill.
- The AWS setup is infrastructure code in `infra/`, a protected path, deployed by the owner (ADR-0021).

## Criteria

The rules of this decision that code checks, each with the tests that prove it (ADR-0045 point 6, J-143).

- ADR-0012-C1 The agent access stack exists; only agent jobs on main can use it [test: tests/J-306/agent-access.test.ts "the role trusts exactly the factory-agents subject, with no wildcard"]
- ADR-0012-C2 Runs stop at their caps and resume [test: tests/J-501/caps.test.ts "a run with a cap of two calls stops after two, and the next run dispatches the same intent"]
- ADR-0012-C3 Outcomes are computed, not estimated [test: tests/J-502/outcomes.test.ts "on the fixture records, each outcome matches its known answer"]
- ADR-0012-C4 The product owner conversation is live and can only draft [test: tests/J-702/chat.test.ts "the call goes to the pinned model, with exactly the draft tool and nothing else"]
- ADR-0012-C5 Console spend is capped and every call is traced [test: tests/J-707/spend.test.ts "every model call leaves one complete log line: draft, model, prompt and reply hashes, tokens, cost"]
- ADR-0012-C6 Every agent workflow run leaves a run record, and a product's outcomes are computed from them [test: tests/J-124/run-ledger.test.ts "jobs get their creation time from the product owner's work, and outcomes count the runs' cost"]
- ADR-0012-C7 Measures per outcome as well as per job [test: tests/J-138/outcome-measures.test.ts "the product status prints measures per outcome, and per delivered job from the jobs' creation"]
