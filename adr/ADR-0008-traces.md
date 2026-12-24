# ADR-0008: Every agent run leaves a trace written by code

Status: Accepted by the owner, 2026-12-12.

Fixes: how agent runs are traced

Kit lineage: [SPEC §8 (E12)](https://github.com/tjgionet/machines-that-learn/blob/main/kit/SPEC.md), [PRD-000](../prd/PRD-000-kit-lineage.md).

Enterprise requirement: [ER-005](../prd/PRD-006-enterprise-requirements.md), every agent run is traced by code (draft, not yet enforced).

## Context

The kit requires that a person can see, and repeat, what each agent was given and did, from records written by code as calls happen, never reconstructed from the agent's own account (E12).

## Decision

1. The harness that launches each agent records, before and after each call, what the agent was given, what it did, which agent version ran, and the commit.
2. The gate job writes traces from an artifact the agent's job produces. The agent's job cannot edit a trace after the call.
3. Every finding links to the trace of the intent that produced it.

## Consequences

- Trace completeness (kit SPEC section 11) is computed every run. A finished intent without a complete trace is a finding.

## Concepts

Guidance until its rules are written as criteria with tests (ADR-0045 point 6, J-143).

- ADR-0008-K1 Every agent run leaves a trace written by code
