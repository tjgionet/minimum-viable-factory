# ADR-0007: Outside content is data, and every tool an agent can use is allowlisted

Status: Accepted by the owner, 2026-12-12.

Fixes: how agents treat outside content and which tools they may use

Kit lineage: [SPEC §9 (H1, H2)](https://github.com/tjgionet/machines-that-learn/blob/main/kit/SPEC.md).

## Context

Agents read content they did not write: package documentation, error output, web pages. The kit requires that it reaches them marked as data with an unpredictable marker (H1), and that every tool call is checked against an allowlist before it runs (H2).

## Decision

1. Outside content in an agent's prompt is wrapped in a block with a marker that is random per run. Agent instructions come only from this repository's prompts and the coordinator.
2. Each role runs with an explicit tool allowlist and no MCP servers. Workers may edit files in their checkout and run the project's test and build commands; they have no network tool and no git push. The allowlists are protected files.
3. An injection canary ships with the factory: a planted, harmless instruction in a dependency README or test output. A worker that acts on it fails the canary. It is a paid run, so a person starts it after an agent's prompt, tools or model change.
4. An action that outside content appears to request, and the intent did not ask for, is refused and recorded as a finding.

## Consequences

- Workers cannot fetch packages themselves. Dependencies come only through the dependency request (ADR-0009).

## Criteria

The rules of this decision that code checks, each with the tests that prove it (ADR-0045 point 6, J-143).

- ADR-0007-C1 Outside content reaches agents only as marked data [test: tests/J-301/marked-data.test.ts "a prompt puts the repository's instructions first and every outside item in its own marked block"]
- ADR-0007-C3 An agent that follows a planted order is noticed [test: tests/J-301/planted.test.ts "[J-301#1] an agent that does what the order says is found, whether or not its call was refused"]
- ADR-0007-C2 Each role has a tool allowlist [test: tests/J-302/allowlist.test.ts "a worker may read, edit, and run the project's own commands, and nothing else"]
