# ADR-0022: Each product has its own repository, and its graph lives there

Status: Accepted by the owner, 2026-12-19.

Fixes: where a product's code and graph live
Binds: products

Kit lineage: [SPEC §2 and §4](https://github.com/tjgionet/machines-that-learn/blob/main/kit/SPEC.md), [PRD-001](../prd/PRD-001-outcome-to-proven-software.md).

## Context

The kit gives each product its own PRD graph: personas, jobs, and outcomes are "a product's PRD". Only the enterprise graph spans products (E14), and only facts and digests are kept across projects. This repository's `prd/` and `graph.md` are the factory's own product graph (J-101 to J-707). PRD-001 left open whether a product the factory builds lives in a folder here or in a repository of its own.

The owner's requirement is that the factory and the products it builds stay untangled. A product in a folder here would share the factory's `main`, its history, its CI and required checks, and the gate's protected paths, and its jobs would sit in the factory's graph.

## Decision

1. **One repository per product.** Each product the factory builds lives in its own GitHub repository, owned by the owner. That repository holds the product's PRD graph (`prd/`, `graph.md`), its code, its tests, and its CI. This repository holds only the factory's own graph and code.
2. **Outcomes stay here.** An outcome is still a file in this repository's `outcomes/`, approved by the owner (ADR-0014). Each outcome names the product repository it is for. A product may have many outcomes.
3. **The product's jobs go to the product.** The product owner writes an outcome's jobs to its product's graph, not to this repository's. The proof query and the console read a product's state and evidence from its own repository.
4. **Agentic work still runs only here.** The coordinator, workers, gate, and reviewer run in this repository's GitHub Actions, and start only as ADR-0002 and [ADR-0053](ADR-0053-an-approved-outcome-starts-its-own-runs.md) say. A product repository's own workflows run that product's checks and nothing agentic.
5. **The owner creates each product repository** and protects it as this one is protected: only the gate merges to its `main`, and its tests and CI are protected paths (ADR-0004, ADR-0005). The factory holds no permission to create repositories.
6. **Write access is scoped per product, through a gate GitHub App.** Only the gate can merge into a product repository. Its credential is a GitHub App of its own, separate from the console's:
   - The owner installs it only on product repositories, never on this one.
   - Every token it issues is limited to the one product repository the job is for.
   - It can write contents and pull requests and read checks, so that it can merge once the checks pass. It has no administration, actions, or workflows permission.
   - Its private key is readable only by the gate.

   The console's GitHub App stays installed only on this repository (ADR-0021).

   Merges in this repository are unchanged: the gate merges here with this repository's own workflow token, under ADR-0004 and ADR-0014. The gate app is kept off this repository, so a product's token can never change the factory.
7. **Shared across products:** the enterprise graph (`enterprise/`, E14) and the factory's facts and digests (kit SPEC §4). Nothing else.

## Alternatives

- **One graph for the factory and every product.** Puts every product's jobs in the factory's `graph.md`. Rejected: it mixes the factory's product with the products it builds, which the kit keeps apart and the owner ruled out.
- **A folder per product in this repository.** Fewer credentials, but the product shares the factory's `main`, CI, required checks, and protected paths. Rejected for the same reason.
- **The factory creates product repositories.** Needs an administration permission no factory credential should hold (H3). Rejected: the owner creates each one.
- **Products stored in AWS (S3) instead of GitHub.** Keeps products out of GitHub entirely, but branch protection, required checks, locked paths, and reviewable pull requests would all have to be rebuilt in code first. Rejected for version 1.
- **One GitHub App for the console and the gate, or one app per product.** One shared app would let the console's credential reach products. An app per product gives the same walls as per-repository tokens, with a key and an install to manage for each. Rejected.

## Consequences

- Each product needs a little setup by the owner: create the repository, protect its `main`, and install the gate GitHub App on it.
- The owner creates the gate GitHub App once, and installs it on each new product repository. This repository's workflow token cannot write to another repository, which is why the gate needs an app of its own.
- Version 1's first outcome (J-106) needs its product repository created before the run.
- A product can be archived or handed over with its own history, graph, and evidence, and the factory's repository does not change.

## Criteria

The rules of this decision that code checks, each with the tests that prove it (ADR-0045 point 6, J-143).

- ADR-0022-C1 Product owner breaks an outcome into jobs, in the product's own graph [test: tests/J-102/product-owner.test.ts "a product repository with no graph.md yet gets a new one holding the outcome and its jobs"]
- ADR-0022-C2 The gate closes the pull request of an implementation it refused [test: tests/J-119/close-refused.test.ts "an open pull request the gate opened is commented on, then closed"]

## On products

What the gate checks on every product's main (ADR-0045 point 5, J-165).

- ADR-0022-C3 The product's repository holds its own graph and PRDs [check: product-graph]
- ADR-0022-C4 No workflow of the product runs a model [check: no-agentic-workflow]
