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

### J-603 Two requirements ship with version 1
- No secrets committed: a secret scanner runs over every patch.
- Dependencies verified: ADR-0009, enforced as a requirement.
- Test: a patch containing a fixture API key is refused and recorded against the requirement.
