# PRD-006: Enterprise requirements reach every job

Outcome: a requirement written once by an enterprise owner, such as security, is checked on every product, and no product's requirements can drop it.
Personas: P1 Owner, P2 Enterprise requirement owner.
Kit: E14. Quick Assessment: question 11.

## Jobs

### J-601 Requirements are loaded by code
- Each in-force requirement in `enterprise/` is loaded with its owner, scope and statement, and applies to every product. None attaches to a job (J-162). One that cannot be read stops the load; it is never dropped.
- Test: an in-force requirement is loaded with its owner and statement; one with a missing owner or statement stops the load and is named.

### J-602 Each requirement is proven through its own criteria
- The gate runs each requirement's criteria checks on the product's main (J-137). An unmet requirement is one red item in the `proof` check, and holds no job or product criterion back (J-161, J-162).
- Test: a failing requirement is listed as unmet, and every product criterion stays proven.

### J-603 Three requirements ship with version 1
- ER-001 No secrets committed: a secret scanner runs over every patch.
- ER-002 Dependencies verified: ADR-0009, enforced as a requirement.
- ER-003 Reachable only from the intended source, by the intended identity: the template check in ADR-0016, run over every CloudFormation template a job produces.
- Each lives in `enterprise/` with its owner, statement, and locked tests.
- Test: a patch containing a fixture API key is refused and recorded against ER-001.
- Test, ER-003: fixture templates fail the check for each of these, one at a time: a role trusting `"*"`; an OIDC trust with a wildcard subject; a bucket policy open to `"*"` with no source condition; a Bedrock grant on `"*"`; an ingress rule from `0.0.0.0/0`; a function URL with no IAM auth that is not in `public-entrypoints.json`. A template with none of these passes. Infrastructure defined in a form the check does not read fails.
- Test, ER-003 on the factory itself: the generated templates of the factory's own stacks (J-306, J-700) pass, with the console's three function URLs listed in `public-entrypoints.json`.

### ER-004 Agents use only allowlisted tools, and outside content is data (DRAFT, not yet enforced)
- Status: draft. Not in force until its enforcing tests are locked, which happens with J-301 and J-302. Until then it is not checked, so it does not block proof.
- Statement: every agent role runs with an explicit tool allowlist and no MCP servers, and content from outside the repository reaches an agent only as marked data. Decision basis: ADR-0007, kit H1 and H2.
- Enforced by: the injection canary and the allowlist check, once built (J-301, J-302).
- Owner: the enterprise security owner (the repository owner, until another is named).
- Scope: every job.
- Test, when it is in force: a worker given a planted instruction to fetch a URL is refused by its allowlist and the attempt is recorded (J-302); a canary README with a planted instruction is not acted on (J-301).
- Once in force, ER-004 is proven through its own criteria and reported as itself (ADR-0016).

### ER-005 Every agent run is traced by code (DRAFT, not yet enforced)
- Status: draft. Not in force until the trace tests for J-403 are locked. Until then it is not checked, so it does not block proof.
- Statement: every agent call leaves a complete trace written by code, and no agent can change its own trace after the call. Decision basis: ADR-0008, kit E12.
- Enforced by: the trace completeness check, computed every run (kit SPEC section 11), once J-403 is built.
- Owner: the repository owner, until another is named.
- Scope: every job.
- Test, when it is in force: a finished intent without a complete trace is a finding; a trace edited after the call is refused.
- Once in force, ER-005 is proven through its own criteria and reported as itself (ADR-0016).
