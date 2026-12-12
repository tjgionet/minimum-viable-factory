# ADR-0003: The graph lives in the repository as files; proof is a query in code

Status: Superseded by [ADR-0011](ADR-0011-factory-in-typescript.md), 2026-12-12. Accepted by the owner earlier the same day; the only change is the factory's own language.

## Context

The kit models the factory's memory as graphs (PRD, ADR, enterprise, exploration) and gives a PostgreSQL schema with the proof query, frontier, and measures (`kit/schema.sql`). A database needs a host that stays up between runs, and the factory runs on Actions with no server (ADR-0002).

## Decision

1. The graph is stored as JSON Lines files under `state/` on a dedicated branch, `factory-state`: one file per node kind and one for edges, append-only. A change to a node is a new node that supersedes it (E8).
2. Only the gate job writes to `factory-state`. Workers and agents never do.
3. The proof query, frontier, brief, and measures are Python functions over those files, standard library only, ported from `kit/schema.sql`. Each is tested against the same known-answer samples as the kit's `kit/tests/schema_tests.sql`, so the port can be shown to agree with the kit.
4. `graph.md` on `main` is the human-readable view of the PRD and ADR graph. The coordinator reads jobs and criteria from it; the exploration graph (intents, facts, findings, evidence) lives only in `state/`.

## Alternatives

- **The kit's PostgreSQL schema on a hosted database.** Closest to the kit, but needs a database reachable from Actions, which means credentials and a public endpoint (H3), and a hosting cost.
- **SQLite file committed to the branch.** One file, real SQL, but binary diffs make history hard to read and to review.

## Consequences

- Every write to the graph is a commit, so the history of every decision and every piece of evidence is in git (E12), and nothing extra needs hosting.
- Concurrent writers would conflict; version 1 has one gate job at a time (ADR-0001), so this does not arise until parallel workers are built.
