# ADR-0007: Outside content is data, and every tool an agent can use is allowlisted

Status: Accepted by the owner, 2026-12-12.

## Context

Agents read content they did not write: package documentation, error output, web pages. The kit requires that it reaches them marked as data with an unpredictable marker (H1), and that every tool call is checked against an allowlist before it runs (H2).

## Decision

1. Any outside content placed in an agent's prompt is wrapped in a block whose marker is random per run, and the content is stripped of that marker first. Agent instructions come only from this repository's prompts and the coordinator.
2. Each role runs Claude Code with an explicit allowlist of tools and no MCP servers. Implementation workers may read and edit files in their checkout and run the project's test and build commands; they have no network tool and no git push. The product owner, testing agent, and reviewer have only the tools their role needs. The allowlist per role is a file in `.github/`, so changing it is a protected change.
3. An injection canary ships with the factory: a dependency README or test output containing a harmless planted instruction. A worker that acts on it fails the canary. It runs on every change to an agent's prompt or allowlist.
4. An action that outside content appears to request, and the intent did not ask for, is recorded as a finding and escalated.

## Consequences

- Workers cannot fetch packages themselves. Dependencies come only through the dependency request (ADR-0009).
