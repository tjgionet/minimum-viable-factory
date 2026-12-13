# PRD-006: Enterprise requirements reach every job

Outcome: a requirement written once by an enterprise owner, such as security, is enforced on every job, and no product's requirements can drop it.
Personas: P1 Owner, P2 Enterprise requirement owner.
Kit: E14. Quick Assessment: question 11.

## Jobs

### J-601 Requirements attach to every job by code
- Each requirement in `enterprise/` attaches to every job (`inherits`). Unattached pairs are computed by code and must be zero.
- Test: adding a job adds the edges; adding a requirement adds an edge to every existing job.

### J-602 Inherited requirements are part of proof
- The proof query (J-201) treats an inherited requirement without a passing enforcing test as unproven, unless a waiver for that job and requirement is recorded with an owner, a reason, and an expiry.
- Test: a job passing its own tests but failing an inherited requirement is unproven; with a current waiver it is proven; once the waiver expires it is unproven again.

### J-603 Three requirements ship with version 1
- ER-001 No secrets committed: a secret scanner runs over every patch.
- ER-002 Dependencies verified: ADR-0009, enforced as a requirement.
- ER-003 Reachable only from the intended source, by the intended identity: the template check in ADR-0016, run over every CloudFormation template a job produces.
- Each lives in `enterprise/` with its owner, statement, and locked tests.
- Test: a patch containing a fixture API key is refused and recorded against ER-001.
- Test, ER-003: fixture templates fail the check for each of these, one at a time: a role trusting `"*"`; an OIDC trust with a wildcard subject; a bucket policy open to `"*"` with no source condition; a Bedrock grant on `"*"`; an ingress rule from `0.0.0.0/0`; a function URL with no IAM auth that is not in `public-entrypoints.json`. A template with none of these passes. Infrastructure defined in a form the check does not read fails.
- Test, ER-003 on the factory itself: the generated templates of the factory's own stacks (J-306, J-700) pass, with the console's three function URLs listed in `public-entrypoints.json`.

### ER-004 Agents use only allowlisted tools, and outside content is data (DRAFT, not yet enforced)
- Status: draft. Not in force until its enforcing tests are locked, which happens with J-301 and J-302. Until then it is not attached to any job, so it does not block proof.
- Statement: every agent role runs with an explicit tool allowlist and no MCP servers, and content from outside the repository reaches an agent only as marked data. Decision basis: ADR-0007, kit H1 and H2.
- Enforced by: the injection canary and the allowlist check, once built (J-301, J-302).
- Owner: the enterprise security owner (the repository owner, until another is named).
- Scope: every job.
- Test, when it is in force: a worker given a planted instruction to fetch a URL is refused by its allowlist and the attempt is recorded (J-302); a canary README with a planted instruction is not acted on (J-301).
- Once in force, ER-004 attaches to every job, and a job without a passing enforcing test is unproven under ADR-0016.

### ER-005 Every agent run is traced by code (DRAFT, not yet enforced)
- Status: draft. Not in force until the trace tests for J-403 are locked. Until then it is not attached to any job, so it does not block proof.
- Statement: every agent call leaves a complete trace written by code, and no agent can change its own trace after the call. Decision basis: ADR-0008, kit E12.
- Enforced by: the trace completeness check, computed every run (kit SPEC section 11), once J-403 is built.
- Owner: the repository owner, until another is named.
- Scope: every job.
- Test, when it is in force: a finished intent without a complete trace is a finding; a trace edited after the call is refused.
- Once in force, ER-005 attaches to every job, and a job without a passing enforcing test is unproven under ADR-0016.
