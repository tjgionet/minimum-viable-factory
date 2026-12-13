# ADR-0015: Every authentication and provisioning failure is logged with its reason, in CloudWatch, from the first deploy

Status: Accepted by the owner, 2026-12-13.

Erratum (2026-12-13): the claim that CloudTrail records the subject GitHub sent for a failed role assumption is wrong. It records the subject only on success (see ADR-0020, retired, kept as history). The rest of this record stands.

## Context

The owner has seen IAM roles switched on without logging tied to them, so failures showed up only as a bare "access denied" with no reason, and fixing them took repeated trial and error. This factory has three places where that can happen:

- **GitHub to AWS.** An agent job exchanging its GitHub OIDC token for the Bedrock role. A mismatch fails in GitHub's log only as `Not authorized to perform sts:AssumeRoleWithWebIdentity`. AWS records the failed call in CloudTrail, including the exact subject GitHub sent, which is the field that explains most failures.
- **AWS to Bedrock.** A role calling a model it may not, or one not enabled in the region. Bedrock logs `InvokeModel`, `InvokeModelWithResponseStream`, `Converse`, and `ConverseStream` to CloudTrail as management events, which are on by default.
- **The console.** Its functions refusing a request: no session, an expired one, the wrong user, a changed draft, a refused path.

There is also a known trap. GitHub changed the OIDC subject format for repositories created after mid-July 2026, adding numeric owner and repository IDs, for example `repo:tjgionet@14298783/minimum-viable-factory@1493830813:environment:factory-agents` in place of `repo:tjgionet/minimum-viable-factory:environment:factory-agents`. This repository was created after that change. A trust policy written for the old format fails on its first use.

The kit asks that failures be recorded by code as they happen (E12), and that what needs a person reaches them with its evidence (E13).

## Decision

1. **CloudTrail into CloudWatch.** The `FactoryAgentAccess` stack creates a CloudTrail trail for management events in the factory's region, delivering to a CloudWatch Logs group with a retention period set. Failed role assumptions and failed Bedrock calls then land in CloudWatch, where they can be searched and alarmed.
2. **An alarm that says why.** A metric filter matches failed `AssumeRoleWithWebIdentity` calls against the factory's role and Bedrock calls that return an access error from either factory role. A CloudWatch alarm on it notifies the owner by email through SNS. The email names the event and links to a saved CloudWatch Logs Insights query that shows each failure's error code, the role, the model, and, for a failed role assumption, the subject GitHub actually sent next to the one the trust policy expects.
3. **No role without its log group.** Every Lambda function's log group is created explicitly in the same stack as the function, with a retention period. Each function's role is granted permission to write to its own log group and no other. A role cannot be deployed without the logging it needs.
4. **Refusals carry a reason code.** The console's functions log every refusal as one structured JSON line with a reason code: `no_session`, `session_expired`, `not_owner`, `bad_origin`, `draft_changed`, `path_refused`, `bedrock_access_denied`, `model_not_enabled`, `over_daily_cap`. The line includes the GitHub user ID, the AWS error code and model ID where they apply, and a request ID. Tokens, secrets, and session values are never logged.
5. **The factory explains its own failures.** When an agent job cannot get AWS credentials or a Bedrock call is refused, the harness records the error and the expected subject in the intent's trace (ADR-0008). It also opens an escalation (J-503) that says what to look up in CloudTrail.
6. **The trust policy matches what GitHub actually sends.** Before `cdk deploy`, a preflight script reads the repository's subject template from GitHub's API (`/repos/tjgionet/minimum-viable-factory/actions/oidc/customization/sub`). It writes the exact expected subject into the trust policy and refuses to continue if it cannot tell the format. The trust policy matches that one subject exactly, with `StringEquals` and no wildcard.
7. **Deploys verify themselves.** After each `cdk deploy`, a verify script checks, and prints the specific cause of any failure:
    - the stack reached a complete state, with the failure reason from the stack's events if not;
    - the OIDC provider and roles exist;
    - Claude model access is enabled in the region;
    - every log group exists;
    - the alarm's email subscription has been confirmed;
    - a test call through each role succeeds.

## Consequences

- An authentication failure arrives as an email with its reason, and the CloudTrail record behind it, rather than as a bare denial in a job log.
- A trail delivering to CloudWatch Logs and an alarm cost a little each month at this volume. Bedrock model invocation logging, which records prompts and replies, stays off: the factory's own traces already record those.
- Because the trust policy is written from GitHub's actual subject template, a future change to that format breaks the preflight script, with a message, instead of the first run.
