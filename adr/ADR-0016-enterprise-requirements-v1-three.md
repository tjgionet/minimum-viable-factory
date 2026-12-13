# ADR-0016: Enterprise requirements attach to every job; version 1 ships three, including source-and-identity access

Status: Accepted by the owner, 2026-12-13. Supersedes ADR-0010.

This restates ADR-0010 with one change: a third requirement, set by the owner, that infrastructure and AI access are reachable only from their intended source and usable only by their intended identity. Everything else in ADR-0010 stands as accepted.

## Context

Security and other enterprise-wide requirements must reach every job as checks that must pass, without each product's requirements restating them (E14). The owner's teams have this gap today: shared security requirements are not merged into feature requirements.

## Decision

1. Enterprise requirements live in `enterprise/`, one folder per requirement: a short statement, an owner, a scope, and its own locked tests. Version 1 supports one scope: every job.
2. Code attaches every requirement to every job (`inherits`). The product owner agent cannot remove one; `enterprise/` is a protected path.
3. The proof query includes them: a job is not proven while any inherited requirement lacks a passing enforcing test, unless a waiver for that job and requirement is recorded with an owner, a reason, and an expiry date.
4. Version 1 ships with three requirements, so the mechanism is exercised from the start:
    1. **ER-001 No secrets committed:** a secret scanner over the diff.
    2. **ER-002 Dependencies verified:** ADR-0009.
    3. **ER-003 Reachable only from the intended source, by the intended identity:** any infrastructure a job defines, and any access to an AI model, can be reached only from the source it is meant for and used only by the identity it is meant for. Section 5 says how code checks it.
5. **How ER-003 is checked.** Version 1 checks infrastructure defined as AWS CloudFormation, including AWS CDK's synthesized templates. A check runs over every template a job produces and fails the job if any of these is true:
    1. An IAM role's trust policy admits any principal (`"*"`), or federates through OIDC without an exact `StringEquals` condition on both the audience and the subject.
    2. A resource policy, such as on a bucket, queue, topic, function, or secret, admits any principal without a condition that ties it to a specific source: a source ARN, source account, principal ARN, or VPC endpoint.
    3. An IAM statement grants a Bedrock invoke action, or any other AI model access, on `"*"` instead of named model or inference profile ARNs.
    4. A network rule allows inbound traffic from anywhere (`0.0.0.0/0` or `::/0`).
    5. An endpoint reachable from the internet without AWS authentication, such as a Lambda function URL with no IAM auth, is not listed in the job's `public-entrypoints.json`. Each entry names the endpoint, the only origins allowed to call it from a browser, and the identity check its code performs. The template must restrict browser origins to that list, and the entry's identity check must have a passing test of its own.

    Infrastructure defined any other way, such as another IaC tool or a cloud other than AWS, fails ER-003 until a check for that form is added by a new ADR. It fails closed.

## Consequences

- A security team can add a requirement once and see it reach every job, including jobs already proven, which become unproven until they pass it.
