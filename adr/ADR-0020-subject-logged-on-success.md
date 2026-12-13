# ADR-0020: CloudTrail records the GitHub subject only on a successful role assumption

Status: Proposed. Awaiting the owner's acceptance. Supersedes the subject claim in ADR-0015 (Context and Decision 2, the sentence about failed role assumptions). Nothing else in ADR-0015 changes.

## Context

ADR-0015 says that for a failed `AssumeRoleWithWebIdentity`, CloudTrail records "the exact subject GitHub sent", and that the saved query shows that subject for each failure. Before J-306 was built, the AWS documentation was checked. For `AssumeRoleWithWebIdentity`, the subject is recorded in `responseElements.subjectFromWebIdentityToken`, which exists only on success. A refused login has no such response element, and its error appears in `errorCode` and `errorMessage`. The earlier claim is wrong, and the saved query would have shown an empty subject for every failure.

## Decision

1. The saved query `factory-auth-failures` reads `responseElements.subjectFromWebIdentityToken` for successful role assumptions, and `errorCode` and `errorMessage` for failures.
2. For a failed role assumption, the subject GitHub sent is not in CloudTrail. The reference for diagnosing it is the subject the trust policy expects, which the preflight writes (ADR-0015 rule 6). The failure alert names the error, and the query shows the expected subject beside the subjects of recent successful logins from the same repository.
3. The AWS documentation is the source of truth for what CloudTrail records. If it changes, this ADR is revisited.

## Consequences

- A failed login is diagnosed by comparing its error with the expected subject from the preflight, not by reading the subject GitHub sent.
- The saved query in `infra/stacks/factory-agent-access.ts` already follows decision 1. No stack change is needed.
- On acceptance, `graph.md` gains a `supersedes` edge from ADR-0020 to ADR-0015 for that sentence, and ADR-0015's status is updated to say it is partly superseded.
