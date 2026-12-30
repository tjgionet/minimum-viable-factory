# ADR-0057: The factory's agents use Claude Sonnet 5.6

Status: Accepted by the owner when merged. Takes the place of the decision to use Sonnet 4.6 until AWS opened the 5.x models.

Fixes: which model agents use

Kit lineage: [SPEC §6 (V7)](https://github.com/tjgionet/machines-that-learn/blob/main/kit/SPEC.md), [ADR-0012](ADR-0012-bedrock-through-oidc.md).

## Context

On 2026-12-29 this account could call Sonnet 5.6. The same review of the same plan, with seven known faults, was run on both models: Sonnet 4.6 found 2 of them, Sonnet 5.6 found 5, twice. With J-241's review the figures were 2, and 6, 6 and 7. These are one to three runs each, and only the review was measured. A token costs a third less, though the same text is about 30 percent more tokens.

A plan fault that the review misses is paid for in every build that follows, so the outcomes need the model that finds more of them.

## Decision

1. **The pin.** `FACTORY_MODEL_ID` is `us.anthropic.claude-sonnet-5-6`, the US cross-region inference profile: a pinned identifier, not an alias (V7).
2. **The role.** `factory-agents-bedrock` may call Sonnet 5.6 and, until the owner removes it, Sonnet 4.6, so that going back is a change of one variable.
3. **The console's chat stays on Sonnet 4.6.** It is streamed and saved in another way, and nothing about it was measured. Changing it is a decision of its own.
4. **Caps.** A run is capped at 50 calls, 2,000,000 tokens and 60 minutes (`FACTORY_CAP_CALLS`, `FACTORY_CAP_TOKENS`, `FACTORY_CAP_MINUTES`). What a project may spend in a month is [ADR-0051](ADR-0051-a-projects-budget-is-its-only-limit-in-dollars.md)'s.

## Consequences

- Work proven under Sonnet 4.6 stays proven: proof rests on locked tests and checks, not on the model that wrote the patch.
- Sonnet 5.6 always thinks before it answers and cannot be forced to call a tool, so an answer without one can come back, and more of a budget is held while a call runs.
- The cost of a proven job is compared within one pin (WO5).

## Concepts

Guidance until its rules are written as criteria with tests (ADR-0045 point 6, J-143).

- ADR-0057-K1 The factory's agents use Claude Sonnet 5.6
