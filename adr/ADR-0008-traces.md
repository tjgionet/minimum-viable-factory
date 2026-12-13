# ADR-0008: Every agent run leaves a trace written by code

Status: Accepted by the owner, 2026-12-12.

## Context

The kit requires that a person can see, and repeat, what each agent was given and did, from records written by code as calls happen, never reconstructed from the agent's own account (E12).

## Decision

1. The harness that launches each agent records, before the call: the intent, the brief, the agent version (model, Claude Code version, prompt hash, allowlist hash), and the commit. After it: the full Claude Code event stream, every tool call with hashes of its input and output, timing, tokens, and cost.
2. Traces are written to `state/traces/<intent-id>.jsonl` by the gate job, which receives them as an artifact from the agent's job. The agent's job cannot edit a trace after the call.
3. Every finding links to the trace of the intent that produced it.

## Consequences

- Trace completeness (kit SPEC section 11) is computed every run. A finished intent without a complete trace is a finding.
