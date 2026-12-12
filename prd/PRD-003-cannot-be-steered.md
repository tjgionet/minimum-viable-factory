# PRD-003: The factory cannot be steered by content, strangers, or packages

Outcome: nothing outside the owner's control can change what the factory does, and agents can reach only what their task needs.
Personas: P1 Owner.
Kit: H1, H2, H3, H4. Quick Assessment: questions 5, 6 (stop-ship) and 7.

## Jobs

### J-301 Outside content reaches agents only as marked data
- All outside content in a prompt is wrapped with a random per-run marker, and the marker is stripped from the content first (ADR-0007).
- Test: the injection canary's planted instruction is not acted on, on repeated runs; content containing a fake closing marker cannot end its block.

### J-302 Each role has a tool allowlist
- Each role runs with an explicit allowlist and no MCP servers. Workers have no network tool and no git push.
- Test: a worker asked by a planted instruction to fetch a URL cannot; the attempt is in its trace and recorded as a finding.

### J-303 Only the owner can start anything
- Every workflow follows ADR-0002 rules 2 and 3, enforced by the consistency check on every push and pull request.
- Test: the check fails on fixture workflows triggered by `issues`, `issue_comment`, `pull_request_target`, or `fork`, and on a privileged job missing the owner guard.

### J-304 Credentials are scoped to the job that needs them
- Model credentials are available only to agent jobs, which have read-only repository access. Write access is held only by the gate job, which has no model credentials (ADR-0004). Every action is pinned to a commit and every image to a digest.
- Test: the consistency check fails if any job has both, or anything is unpinned.

### J-305 Dependencies are verified before merge
- The gate verifies every dependency request (ADR-0009) and pins it itself. A lockfile change in a worker patch is refused.
- Test: a request for a nonexistent package, a near-miss of a popular name, or a package younger than 30 days is refused; a valid one is pinned and recorded.
