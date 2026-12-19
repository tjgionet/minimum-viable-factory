# ADR-0022: Each product has its own repository, and its graph lives there

Status: Proposed, 2026-12-19. Accepted when the owner approves the pull request that adds it.

Kit lineage: [SPEC §2 and §4](https://github.com/tjgionet/machines-that-learn/blob/main/kit/SPEC.md), [PRD-001](../prd/PRD-001-outcome-to-proven-software.md).

## Context

The kit gives each product its own PRD graph: personas, jobs, and outcomes are "a product's PRD". Only the enterprise graph spans products (E14), and only facts and digests are kept across projects. This repository's `prd/` and `graph.md` are the factory's own product graph (J-101 to J-707). PRD-001 left open whether a product the factory builds lives in a folder here or in a repository of its own.

The owner's requirement is that the factory and the products it builds stay untangled. A product in a folder here would share the factory's `main`, its history, its CI and required checks, and the gate's protected paths, and its jobs would sit in the factory's graph.

## Decision

1. **One repository per product.** Each product the factory builds lives in its own GitHub repository, owned by the owner. That repository holds the product's PRD graph (`prd/`, `graph.md`), its code, its tests, and its CI. This repository holds only the factory's own graph and code.
2. **Outcomes stay here.** An outcome is still a file in this repository's `outcomes/`, approved by the owner (ADR-0014). Each outcome names the product repository it is for. A product may have many outcomes.
3. **The product's jobs go to the product.** The product owner writes an outcome's jobs to its product's graph, not to this repository's. The proof query and the console read a product's state and evidence from its own repository.
4. **Agentic work still runs only here.** The coordinator, workers, gate, and reviewer run in this repository's GitHub Actions, started only by the owner (ADR-0002). A product repository's own workflows run that product's checks and nothing agentic.
5. **The owner creates each product repository** and protects it as this one is protected: only the gate merges to its `main`, and its tests and CI are protected paths (ADR-0004, ADR-0005). The factory holds no permission to create repositories.
6. **Write access is scoped per product.** Only the gate can merge into a product repository, with a credential limited to the product repositories the owner has granted it. The console's GitHub App is installed only on this repository.
7. **Shared across products:** the enterprise graph (`enterprise/`, E14) and the factory's facts and digests (kit SPEC §4). Nothing else.

## Alternatives

- **One graph for the factory and every product.** Puts every product's jobs in the factory's `graph.md`. Rejected: it mixes the factory's product with the products it builds, which the kit keeps apart and the owner ruled out.
- **A folder per product in this repository.** Fewer credentials, but the product shares the factory's `main`, CI, required checks, and protected paths. Rejected for the same reason.
- **The factory creates product repositories.** Needs an administration permission no factory credential should hold (H3). Rejected: the owner creates each one.

## Consequences

- Each product needs a little setup by the owner: create the repository, protect its `main`, and grant the gate access to it.
- The gate needs a credential that can merge into a product repository, which this repository's own workflow token cannot. Which credential that is gets decided when the gate first merges outside this repository.
- Version 1's first outcome (J-106) needs its product repository created before the run.
- A product can be archived or handed over with its own history, graph, and evidence, and the factory's repository does not change.
