# ADR-0017: The graph sits behind one storage interface, starts in the repository, and moves to an AWS data store after version 1

Status: Moved out of the ADRs on 2026-12-13: where the graph is stored does not change the outcomes. The text is kept as history.

This restates ADR-0011 with one change, set by the owner: the graphs are not to stay in GitHub for good. The PRD graph, the ADR graph, and the factory's other graphs move to an appropriate AWS document store or database after version 1. Version 1 keeps ADR-0011's files, behind one interface, so the move replaces storage and nothing else. Everything else in ADR-0011 stands as accepted.

## Context

The owner chose TypeScript as the first language the factory builds (ADR-0009), and chose to write the factory itself in TypeScript too, so there is one toolchain, one test setup, and one package system to harden.

The kit models the factory's memory as graphs (PRD, ADR, enterprise, exploration) and gives a PostgreSQL schema with the proof query, frontier, and measures (`kit/schema.sql`). A database needs a host that stays up between runs, and the factory runs on Actions with no server (ADR-0002).

## Decision

1. In version 1, the graph is stored as JSON Lines files under `state/` on a dedicated branch, `factory-state`: one file per node kind and one for edges, append-only. A change to a node is a new node that supersedes it (E8).
2. Only the gate job writes to `factory-state`. Workers and agents never do.
3. The factory, including the coordinator, gate, proof query, frontier, brief, and measures, is written in TypeScript on Node.js in strict mode, with as few dependencies as possible, each verified like any other (ADR-0009). The proof query, frontier, brief, and measures are functions over those files, ported from `kit/schema.sql`. Each is tested against the same known-answer samples as the kit's `kit/tests/schema_tests.sql`, so the port can be shown to agree with the kit.
4. `graph.md` on `main` is the human-readable view of the PRD and ADR graph. The coordinator reads jobs and criteria from it; the exploration graph (intents, facts, findings, evidence) lives only in `state/`.
5. **One storage interface.** Every read and write of any graph goes through one TypeScript interface, `GraphStore`: append a node, append an edge, and read nodes and edges by kind, ID, and time. Nothing else in the factory touches storage directly. Version 1 has one implementation of it, over the files on `factory-state`.
6. **One contract test suite.** A test suite written against `GraphStore`, not against any implementation, includes the kit's known-answer samples for proof, frontier, and measures. Any store has to pass it before the factory may use it.
7. **The move to AWS comes after version 1, by its own ADR.** That ADR picks the store, after the factory has real usage to size it by, from candidates such as:
    - Amazon Aurora PostgreSQL Serverless, which can run the kit's own `schema.sql` and proof query without a port;
    - Amazon DynamoDB, the cheapest at low volume, with the queries kept in TypeScript;
    - Amazon Neptune, a graph database, if the graphs outgrow both.

    Whichever is chosen must:
    - pass the contract suite;
    - meet ER-003, so that only the gate's identity, from this repository's main branch, can write, and nothing is reachable from the internet;
    - log access and failures to CloudWatch as ADR-0015 requires;
    - come with a one-time migration that copies every node and edge, with their history, and proves the copy by running the contract suite and comparing proof results before and after.
8. **The PRD and ADR documents.** After the move, the store is the system of record for the PRD and ADR graphs, and `graph.md` and the Markdown files under `prd/` and `adr/` become views generated from it. Until then, they are the source, as now.

## Alternatives

- **The kit's PostgreSQL schema on a hosted database.** Closest to the kit, but needs a database reachable from Actions, which means credentials and a public endpoint (H3), and a hosting cost.
- **SQLite file committed to the branch.** One file, real SQL, but binary diffs make history hard to read and to review.

## Consequences

- Every write to the graph is a commit, so the history of every decision and every piece of evidence is in git (E12), and nothing extra needs hosting.
- Concurrent writers would conflict; version 1 has one gate job at a time (ADR-0001), so this does not arise until parallel workers are built. A database in AWS removes that limit, which is one reason to move before building parallel workers.
- Version 1 needs no database, no AWS write access for the gate, and no hosting, so the minimum stays minimal. The interface and contract suite are the only cost now, and they also make the port from the kit's schema easier to test.
- After the move, the gate job needs AWS credentials that can write to the store: a second role, separate from the agents' Bedrock role, assumable only by the gate's job from `main` (ER-003).
