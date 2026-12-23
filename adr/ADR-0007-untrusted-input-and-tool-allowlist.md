# ADR-0007: Outside content is data, and every tool an agent can use is allowlisted

Status: Accepted by the owner, 2026-12-12.

Fixes: how agents treat outside content and which tools they may use

Kit lineage: [SPEC §9 (H1, H2)](https://github.com/tjgionet/machines-that-learn/blob/main/kit/SPEC.md), [PRD-000](../prd/PRD-000-kit-lineage.md).

## Context

Agents read content they did not write: package documentation, error output, web pages. The kit requires that it reaches them marked as data with an unpredictable marker (H1), and that every tool call is checked against an allowlist before it runs (H2).

## Decision

1. Outside content in an agent's prompt is wrapped in a block with a marker that is random per run. Agent instructions come only from this repository's prompts and the coordinator.
2. Each role runs with an explicit tool allowlist and no MCP servers. Workers may edit files in their checkout and run the project's test and build commands; they have no network tool and no git push. The allowlists are protected files.
3. An injection canary ships with the factory: a planted, harmless instruction in a dependency README or test output. A worker that acts on it fails the canary, which runs on every change to an agent's prompt or allowlist.
4. An action that outside content appears to request, and the intent did not ask for, is recorded as a finding and escalated.

## Consequences

- Workers cannot fetch packages themselves. Dependencies come only through the dependency request (ADR-0009).
