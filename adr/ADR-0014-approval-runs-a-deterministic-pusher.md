# ADR-0014: The owner's approval runs a deterministic pusher, never an agent

Status: Proposed. Direction chosen by the owner on 2026-12-12: the product owner agent drafts, the owner approves, deterministic code pushes.

## Context

The kit's rule is that code decides and LLMs propose (V6), and that a model is never the only thing between work and the repository. If the agent pushed the owner's approved draft, the model would still sit in that path.

## Decision

1. The product owner agent writes drafts only: a proposed outcome file, and any changes it suggests to existing outcomes. It has no tool that writes anywhere but the drafts table.
2. The page shows the owner the exact file that will be committed, as a diff. The owner's Approve click goes straight to `pusher`, with the draft's ID and a hash of the content the owner saw.
3. `pusher` is deterministic code with no model. Before acting it checks:
    1. the session is the owner's;
    2. the draft's content still matches the hash the owner approved;
    3. the change touches only `outcomes/`, as new or changed Markdown files with the outcome sections the factory expects, under a size cap;
    4. the file names follow `outcomes/NNNN-short-name.md`.
4. If every check passes, `pusher` commits the file to a new branch and opens a pull request, using the GitHub App's installation token. That token is scoped to this repository, with contents and pull request permissions only, and it lives in AWS Secrets Manager, readable by `pusher` alone.
5. The owner merges the pull request. The factory reads outcomes only from `main` (J-101), so nothing reaches the factory without that merge.
6. **Run.** When the owner presses Run on the page, `pusher` starts the factory workflow with the owner's own GitHub user token from sign-in, so GitHub records the owner as the actor and the workflow's owner-only check passes (ADR-0002). A token belonging to the app would be refused by that check, by design.

## Consequences

- An approved outcome takes two clicks: Approve on the page, then merge in GitHub. The merge is the moment the owner commits to the outcome, and it keeps ADR-0002's rule that outcomes reach `main` only through the owner.
- If a draft changes after the owner approved it, the hash check refuses it, and the owner has to approve again.
