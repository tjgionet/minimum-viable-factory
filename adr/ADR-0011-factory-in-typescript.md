# ADR-0011: The factory is written in TypeScript

Status: Accepted by the owner, 2026-12-12.

Fixes: the factory's language

## Context

The owner chose TypeScript as the first language the factory builds (ADR-0009), and chose to write the factory itself in TypeScript too, so there is one toolchain, one test setup, and one package system to harden.

## Decision

1. The factory, including the coordinator, gate, proof query, frontier, brief, and measures, is written in TypeScript on Node.js in strict mode, with as few dependencies as possible, each verified like any other (ADR-0009).
2. The proof query, frontier, brief, and measures are ported from the kit's schema and tested against the kit's known-answer samples, so the port can be shown to agree with the kit.

## Alternatives

- **The kit's PostgreSQL schema on a hosted database.** Closest to the kit, but it needs a database reachable from the factory's jobs, which means credentials and a public endpoint (H3), and a hosting cost.

## Consequences

- One toolchain, one test setup, and one package system for the factory and for the projects it builds.

## Concepts

Guidance until its rules are written as criteria with tests (ADR-0045 point 6, J-143).

- ADR-0011-K1 The factory is written in TypeScript
