# ADR-0006: Hard budgets, and how agents reach the model

Status: Superseded by [ADR-0012](ADR-0012-bedrock-through-oidc.md), 2026-12-12. Accepted by the owner earlier the same day; the budgets stand, and only model access changed, to Amazon Bedrock.

## Context

The owner is on GitHub's Free plan. GitHub runners on a public repository are free, so the cost that limits the factory is model usage. The kit requires that runs have caps, stop cleanly at a cap, and resume (E7), and that model versions are pinned (V7).

## Decision

1. Agents run through Claude Code in print mode, pinned to an exact version, on the owner's Claude subscription token (`CLAUDE_CODE_OAUTH_TOKEN` secret), or on an API key if one is set instead. Models are named explicitly, never "latest".
2. Each run has caps on model calls, turns per call, and, where the backend reports it, cost. Defaults: 40 calls and 30 minutes of wall time per run. They are repository variables the owner can change.
3. When a cap is reached the run stops, records why, and leaves the graph and frontier intact. The next run resumes from the frontier.
4. Cost per proven job and calls per proven job are computed every run (WO5) and shown in the run summary, so the owner can see what a job costs before deciding to run more.

## Consequences

- A run on a subscription token counts against the owner's plan limits. If a run hits those limits, the calls fail, the run stops at that point, and it resumes later, like any other cap.
- One run proves a few small jobs at most. That is the intended pace for version 1.
