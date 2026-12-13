# ADR-0014: The owner's approval runs a deterministic pusher, never an agent

Status: Accepted by the owner, 2026-12-12. Narrows ADR-0013: the `pusher` function opens pull requests only, and does not start factory runs.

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
6. **Run.** The page's Run button is a link to the factory workflow's own Run page in GitHub, where the owner starts it signed in as themselves. The console holds no credential that can start a run, and the workflow's owner-only check (ADR-0002) applies exactly as it does for any run.
7. **No stored user token.** Sign-in uses the GitHub App only to learn who the owner is. The backend keeps no GitHub user token after sign-in.

## Consequences

- An approved outcome takes two clicks: Approve on the page, then merge in GitHub. The merge is the moment the owner commits to the outcome, and it keeps ADR-0002's rule that outcomes reach `main` only through the owner. It also means the internet-facing backend can at most open a pull request: a compromise of the AWS account cannot change `main` (H3).
- Starting a run takes one click on GitHub's own page instead of on the console. This was chosen to keep version 1 minimal: a Run button that starts runs itself would need a stored credential, a job, and code, and would add nothing the kit asks for. It can be added later by a new ADR.
- If a draft changes after the owner approved it, the hash check refuses it, and the owner has to approve again.
