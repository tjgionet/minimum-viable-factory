# ADR-0015: Every authentication and provisioning failure is logged with its reason, in CloudWatch, from the first deploy

Status: Accepted by the owner, 2026-12-13.

Fixes: how authentication and provisioning failures are logged

Kit lineage: [SPEC §8 (E12, E13)](https://github.com/tjgionet/machines-that-learn/blob/main/kit/SPEC.md), [PRD-000](../prd/PRD-000-kit-lineage.md).

## Context

The owner has seen IAM roles switched on without logging tied to them, so failures showed up only as a bare "access denied", and fixing them took repeated trial and error. This factory has three places where that can happen:

- **GitHub to AWS.** An agent job exchanging its GitHub OIDC token for the Bedrock role. A mismatch fails in GitHub's log only as `Not authorized to perform sts:AssumeRoleWithWebIdentity`.
- **AWS to Bedrock.** A role calling a model it may not, or one not enabled in the region. Bedrock's model invocation calls are management events, logged to CloudTrail by default.
- **The console.** Its functions refusing a request.

There is also a known trap. GitHub changed the OIDC subject format for repositories created after mid-July 2026 to include numeric owner and repository IDs. This repository was created after that change, and a trust policy written for the old format fails on its first use.

The kit asks that failures be recorded by code as they happen (E12), and that what needs a person reaches them with its evidence (E13).

## Decision

1. **CloudTrail into CloudWatch.** The `FactoryAgentAccess` stack records management events in the factory's region to a CloudWatch Logs group with a retention period, so failures can be searched and alarmed.
2. **An alarm that says why.** Failed role assumptions and access errors from the factory's roles notify the owner by email, linking to a saved query that shows each failure's error code, role, model, and the subject GitHub sent. On a refused role assumption CloudTrail records that subject as `userIdentity.userName` and the role in `resources`, not in `requestParameters` (seen on 2026-12-18). A subject mismatch is found by comparing it with the expected subject written by the preflight (point 6).
3. **No role without its log group.** Every function's log group is created in the same stack as the function, with a retention period, and each function can write only to its own.
4. **Refusals carry a reason code.** The console logs every refusal as one structured line with a reason code. Tokens, secrets, and session values are never logged. The codes are defined in code.
5. **The factory explains its own failures.** When an agent job cannot get AWS credentials or a model call is refused, the harness records the error and the expected subject in the intent's trace (ADR-0008) and opens an escalation (J-503) saying what to look up.
6. **The trust policy matches what GitHub sends.** Before deploy, a preflight script reads the repository's subject template from GitHub's API and writes the exact expected subject into the trust policy, matched exactly with no wildcard. It refuses to continue if it cannot tell the format.
7. **Deploys verify themselves.** After each deploy, a verify script checks the stack, roles, model access, log groups, alarm subscription, and a test call through each role, and names the cause of any failure.

## Consequences

- An authentication failure arrives as an email with its reason and the CloudTrail record behind it, rather than as a bare denial in a job log.
- A trail and an alarm cost a little each month at this volume. Bedrock model invocation logging, which records prompts and replies, stays off: the factory's own traces already record those.
- Because the trust policy is written from GitHub's actual subject template, a future change to that format breaks the preflight with a message, instead of the first run.

## Criteria

The rules of this decision that code checks, each with the tests that prove it (ADR-0045 point 6, J-143).

- ADR-0015-C1 The agent access stack exists; only agent jobs on main can use it [test: tests/J-306/agent-access.test.ts "the role trusts exactly the factory-agents subject, with no wildcard"]
- ADR-0015-C2 Escalations reach the owner [test: tests/J-503/escalations.test.ts "a fixture constraint conflict produces one escalation, with a summary, the evidence, and the decision asked for"]
- ADR-0015-C3 The console stack exists; each function holds only what it needs [test: tests/J-700/console-stack.test.ts "neither role has managed policies, a permissions boundary to widen, wildcard actions, or a wildcard resource"]
- ADR-0015-C4 Only the owner can sign in [test: tests/J-701/sign-in.test.ts "another GitHub user signing in gets no session"]
