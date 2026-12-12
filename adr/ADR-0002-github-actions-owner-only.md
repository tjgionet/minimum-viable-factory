# ADR-0002: Runs on GitHub Actions in this repository, started only by its owner

Status: Accepted by the owner, 2026-12-12.

## Context

The kit requires that the coordinator's interface is not reachable from the public internet and that access is scoped (H3). This repository is public, and its owner wants nothing a stranger does, such as opening an issue or pull request, commenting, or forking, to start agentic work. The owner has a free GitHub account.

## Decision

1. The coordinator, workers, gate, and reviewer run as GitHub Actions jobs in this repository. There is no server and no listening interface: the control plane is the workflow files and the graph in the repository (ADR-0011).
2. Workflows that can use a secret or write to the repository run only on `workflow_dispatch` (the owner presses Run) or `schedule`. Every such job carries `if: github.repository == 'tjgionet/minimum-viable-factory' && github.actor == github.repository_owner`.
3. No workflow runs on `pull_request_target`, `issues`, `issue_comment`, `fork`, `workflow_run`, `repository_dispatch`, or any other event a stranger can cause. A plain `pull_request` workflow may run the tests, with a read-only token and no secrets.
4. A consistency check, run on every push and pull request, fails if any workflow breaks rules 2 or 3, or uses an action not pinned to a commit or a container image not pinned to a digest. It implements the same rules as machines-that-learn's check (`kit_check.py`, `workflow_problems`), ported to TypeScript (ADR-0011), with the same test cases.
5. Outcomes are submitted as files in `outcomes/` committed by the owner, not as issues, so an outcome is something the owner wrote.

## Consequences

- On a public repository, standard GitHub-hosted runners cost nothing, allow 20 concurrent jobs on the Free plan, and up to 6 hours per job. That is enough for version 1, which runs one worker at a time.
- If the repository becomes private, the Free plan includes about 2,000 Linux minutes a month, and runs must stay inside that.
- Repository settings that code cannot check are listed in the README and set by hand: fork pull request workflows need approval, the default token is read-only, and `main` is protected.
