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

### J-306 The agent access stack exists, and only agent jobs on main can use it
- `infra/` holds a TypeScript template generator with no packages. Its `FactoryAgentAccess` stack creates, as ADR-0012 decides:
    - the GitHub OIDC identity provider;
    - the agents' IAM role, which trusts only tokens whose subject is exactly the one GitHub sends for this repository's `factory-agents` environment, read from GitHub's API by the preflight script (ADR-0015), and allows only `bedrock:InvokeModel` and `bedrock:InvokeModelWithResponseStream` on the pinned model or inference profile identifiers;
    - an AWS Budgets alert on Bedrock spend, at a monthly amount the owner sets, emailed to the owner;
    - the CloudTrail trail into CloudWatch Logs, the auth-failure metric filter and alarm, and the saved query that explains each failure (ADR-0015).
- No long-lived AWS access key exists for the factory anywhere.
- `infra/` is a person's change (ADR-0013): the owner reviews it in a pull request and deploys it with `npm run infra:deploy`. CI runs its tests on every change.
- Tests, against the generated CloudFormation template, with no AWS calls: the trust policy's subject is exact, with no wildcard, and equals the preflight script's output; the role allows those two actions on those identifiers and nothing else; the budget alert, trail, log group, metric filter, and alarm exist.
- Preflight test: given a fixture subject template in the new immutable-ID format, the script writes that subject; given one it cannot read, it stops with a message.
- After the owner deploys it, the verify script passes (ADR-0015), and an agent job on `main` in the `factory-agents` environment gets a reply from the pinned model. The run is recorded as evidence.
- Two deliberate failures, each recorded as evidence:
    - **Another branch is stopped by GitHub.** A run of the agent access check from a branch other than `main` is refused by the `factory-agents` environment before GitHub issues a token, so nothing reaches AWS.
    - **Another identity is stopped by AWS.** A job whose GitHub token carries any other subject, such as a job in a scratch repository the owner controls, is refused by the role. The refusal triggers the auth-failure alarm, and the saved query shows the refused call's error code and role. CloudTrail does not record the subject of a refused call (ADR-0015), so the subject is checked against the one the preflight wrote (SETUP.md, If something fails, step 3).

### J-305 Dependencies are verified before merge
- The gate verifies every dependency request (ADR-0009) and pins it itself. A lockfile change in a worker patch is refused.
- Test: a request for a nonexistent package, a near-miss of a popular name, or a package younger than 30 days is refused; a valid one is pinned and recorded.
