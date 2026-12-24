# ADR-0002: Runs on GitHub Actions in this repository, started only by its owner

Status: Accepted by the owner, 2026-12-12.

Fixes: who can start the factory's runs

Kit lineage: [SPEC §9 (H3)](https://github.com/tjgionet/machines-that-learn/blob/main/kit/SPEC.md), [PRD-000](../prd/PRD-000-kit-lineage.md).

## Context

The kit requires that the coordinator's interface is not reachable from the public internet, and that access requires authentication (H3). The coordinator runs in GitHub Actions, which has no public interface of its own. The repository is public, and its owner wants nothing a stranger does, such as opening an issue or pull request, commenting, or forking, to start agentic work.

## Decision

1. The coordinator, workers, gate, and reviewer run as GitHub Actions jobs in this repository. There is no server: the control plane is the workflow files and the graph in the repository.
2. A workflow that can use a secret or write to the repository runs only when the owner starts it or on a schedule, and only for this repository and its owner.
3. No workflow runs on an event a stranger can cause. A pull request may run the tests with a read-only token and no secrets.
4. A consistency check on every push and pull request enforces rules 2 and 3 and requires actions and container images to be pinned. It is ported from machines-that-learn's check, with the same test cases.
5. Outcomes are files in `outcomes/`, not issues. The owner approves them, and they reach the repository through the gate (ADR-0014).

## Consequences

- Hosted runners on a public repository cost nothing. If the repository becomes private, runs must fit the Free plan's monthly minutes.
- Repository settings that code cannot check are listed in the README and set by hand.

## Criteria

The rules of this decision that code checks, each with the tests that prove it (ADR-0045 point 6, J-143).

- ADR-0002-C1 Credentials scoped to the job that needs them [test: tests/J-304/credentials.test.ts "the split ADR-0004 asks for passes: the agent job reads, the gate job writes and holds no credential"]
- ADR-0002-C2 Outcomes are files in `outcomes/`, approved by the owner, merged through the gate [test: tests/J-101/outcomes.test.ts "an outcome committed to outcomes/ on main creates an outcome node; the same text elsewhere creates nothing"]
- ADR-0002-C3 Escalations reach the owner [test: tests/J-503/escalations.test.ts "a fixture constraint conflict produces one escalation, with a summary, the evidence, and the decision asked for"]
- ADR-0002-C4 Run links to GitHub's own Run page [test: tests/J-704/run-link.test.ts "the Run link points to this repository's factory workflow page in GitHub"]
