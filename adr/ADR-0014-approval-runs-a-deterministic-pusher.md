# ADR-0014: The owner's approval runs a deterministic pusher, never an agent

Status: Accepted by the owner, 2026-12-12. Narrows ADR-0013: the `pusher` function opens pull requests only, and does not start factory runs.

Kit lineage: [SPEC §10 (V6)](https://github.com/tjgionet/machines-that-learn/blob/main/kit/SPEC.md), [PRD-000](../prd/PRD-000-kit-lineage.md).

## Context

The kit's rule is that code decides and LLMs propose (V6), and that a model is never the only thing between work and the repository. If the agent pushed the owner's approved draft, the model would still sit in that path.

## Decision

1. The product owner agent writes drafts only. It has no tool that writes anywhere except the drafts store.
2. The page shows the owner the exact change that will be committed. Approve sends the draft's identifier and a hash of the content the owner saw to `pusher`.
3. `pusher` is deterministic code with no model. It refuses unless the session is the owner's, the content still matches the approved hash, and the change touches only `outcomes/` in the expected format. Its checks are in code, not here.
4. If the checks pass, `pusher` commits the file to a new branch and opens a pull request, using a token scoped to this repository's contents and pull requests and readable by `pusher` alone.
5. The owner merges the pull request. The factory reads outcomes only from `main` (J-101), so nothing reaches the factory without that merge.
6. **Run.** The page's Run control links to the factory workflow's own Run page on GitHub, where the owner starts it signed in as themselves. The console holds no credential that can start a run, and the owner-only rule (ADR-0002) applies as it does for any run.
7. **No stored user token.** Sign-in uses the GitHub App only to learn who the owner is. The backend keeps no GitHub user token after sign-in.

## Consequences

- An approved outcome takes two clicks: Approve on the page, then merge in GitHub. The merge is the owner's commitment to the outcome, and the internet-facing backend can at most open a pull request. A compromise of the AWS account cannot change `main` (H3).
- Starting a run takes one click on GitHub's own page. A Run button that started runs itself would need a stored credential and would add nothing the kit asks for; it can be added later by a new ADR.
- If a draft changes after the owner approved it, the hash check refuses it and the owner approves again.
