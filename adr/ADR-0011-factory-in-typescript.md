# ADR-0011: The factory is written in TypeScript; the graph stays in the repository as files

Status: Superseded by [ADR-0017](ADR-0017-graph-store-moves-to-aws.md), 2026-12-13. Accepted by the owner 2026-12-12 (superseding ADR-0003); the only change is that the graphs move to AWS after version 1, behind one storage interface.

This restates ADR-0003 with one change: the factory's own code is TypeScript, not Python. Everything else in ADR-0003 stands as accepted.

## Context

The owner chose TypeScript as the first language the factory builds (ADR-0009), and chose to write the factory itself in TypeScript too, so there is one toolchain, one test setup, and one package system to harden.

The kit models the factory's memory as graphs (PRD, ADR, enterprise, exploration) and gives a PostgreSQL schema with the proof query, frontier, and measures (`kit/schema.sql`). A database needs a host that stays up between runs, and the factory runs on Actions with no server (ADR-0002).

## Decision

1. The graph is stored as JSON Lines files under `state/` on a dedicated branch, `factory-state`: one file per node kind and one for edges, append-only. A change to a node is a new node that supersedes it (E8).
2. Only the gate job writes to `factory-state`. Workers and agents never do.
3. The factory, including the coordinator, gate, proof query, frontier, brief, and measures, is written in TypeScript on Node.js in strict mode, with as few dependencies as possible, each verified like any other (ADR-0009). The proof query, frontier, brief, and measures are functions over those files, ported from `kit/schema.sql`. Each is tested against the same known-answer samples as the kit's `kit/tests/schema_tests.sql`, so the port can be shown to agree with the kit.
4. `graph.md` on `main` is the human-readable view of the PRD and ADR graph. The coordinator reads jobs and criteria from it; the exploration graph (intents, facts, findings, evidence) lives only in `state/`.

## Alternatives

- **The kit's PostgreSQL schema on a hosted database.** Closest to the kit, but needs a database reachable from Actions, which means credentials and a public endpoint (H3), and a hosting cost.
- **SQLite file committed to the branch.** One file, real SQL, but binary diffs make history hard to read and to review.

## Consequences

- Every write to the graph is a commit, so the history of every decision and every piece of evidence is in git (E12), and nothing extra needs hosting.
- Concurrent writers would conflict; version 1 has one gate job at a time (ADR-0001), so this does not arise until parallel workers are built.
