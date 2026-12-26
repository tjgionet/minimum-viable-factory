# ADR-0017: Agents use Claude Sonnet 4.6 until AWS opens the 5.x models

Status: Accepted by the owner, 2026-12-18. Temporary; superseded when Sonnet 5.5 or Opus 5.5 can be called from this account.

Fixes: which model agents use

Kit lineage: [SPEC §6 (V7)](https://github.com/tjgionet/machines-that-learn/blob/main/kit/SPEC.md), [ADR-0012](ADR-0012-bedrock-through-oidc.md).

The pinned model moves from Claude Opus 5.5 to Claude Sonnet 4.6, for as long as AWS keeps the Claude 5.x models closed to this account.

## Context

ADR-0012 pins each role's model. The pin was Opus 5.5 (`us.anthropic.claude-opus-5-5`). In account 721030877218 every Claude 5.x quota (Opus 5.5, Opus 5, Sonnet 5.5, Sonnet 5, Haiku 5.5) is applied at 0 in us-east-1, us-west-1 and us-west-2, cross-region and global. Calls are refused with "not available for this account". A Service Quotas request cannot lift it; it needs an AWS Support case, which is open.

On 2026-12-18 the Claude 4.x quotas were above 0: Sonnet 4.6 at 6,000,000 tokens and 10 requests per minute. A 20-token Converse call to `us.anthropic.claude-sonnet-4-6` succeeded. Sixteen jobs (J-306's live check, J-301, J-302, J-403, J-102, J-103, J-404, J-700 to J-707, J-106) wait on a working model.

## Decision

1. **The pin.** `FACTORY_MODEL_ID` is `us.anthropic.claude-sonnet-4-6`, the US cross-region inference profile. It is a pinned identifier, not an alias (V7). `FACTORY_AWS_REGION` stays `us-east-1`.
2. **The role.** FactoryAgentAccess allows the Sonnet 4.6 profile and the foundation model in each Region it routes to (us-east-1, us-east-2, us-west-2). The Opus 5.5 ARNs stay allowed, so the swap back is a variable change.
3. **Caps.** Each run is capped at 50 calls, 2,000,000 tokens, US$3 and 60 minutes (`FACTORY_CAP_CALLS`, `FACTORY_CAP_TOKENS`, `FACTORY_CAP_COST_USD`, `FACTORY_CAP_MINUTES`). What a project may spend in a month is [ADR-0048](ADR-0048-each-project-has-a-budget.md)'s.
4. **Temporary.** The AWS Support case stays open. When Sonnet 5.5 or Opus 5.5 can be called, the owner chooses the pin again and records it in a new ADR that supersedes this one.

## Consequences

- Work proven under Sonnet 4.6 stays proven. Proof rests on locked tests and checks, not on the model that wrote the patch.
- Cost per proven job will differ between the two pins; outcome measures (WO5) are compared within one pin.
- Swapping back needs `FACTORY_MODEL_ID` changed and, if the Opus ARNs were ever removed, a redeploy.

## Concepts

Guidance until its rules are written as criteria with tests (ADR-0045 point 6, J-143).

- ADR-0017-K1 Agents use Claude Sonnet 4.6 until AWS opens the 5.x models
