# PRD-002: Code decides what is done, and the agents cannot change how it decides

Outcome: a job is done only when checks prove it, and nothing an agent writes or says can change that.
Personas: P1 Owner.
Kit: V1, V2, V3, V6. Quick Assessment: questions 1, 2, 3, 4 (2, 3 and 4 are stop-ship).

## Jobs

### J-201 The proof query decides proven
- A criterion is proven when every test that proves it has a latest run of every required check type that passes, and no challenge on it is open (kit SPEC section 7). Nothing holds another: an unmet enterprise requirement is reported as itself, never through a job or another criterion.
- A job is not proven; it is delivered, and what it pursued is proven or not (ADR-0047).
- It is a function over the graph store interface, ported from the kit's `proven_job_ids`, and returns the same answers as the kit's known-answer samples. No code outside the store's implementation reads `state/` directly.
- A job's status field is a cache. Nothing reads it to decide anything.
- Test: the kit's known-answer cases for proof pass against the port, written as part of the `GraphStore` contract suite so that any later store must pass them too.

### J-202 Validators record evidence; reports are not evidence
- The gate runs each required check (ADR-0005) on the job's branch and writes an evidence record: check type, result, commit, run link. Only the gate writes evidence.
- A worker's text, a reviewer's approval, or any model output is never recorded as passing evidence.
- Test: a worker patch whose summary says "all tests pass" while a test fails leaves the job unproven.

### J-203 Tests are locked by path
- The gate refuses an implementation patch that touches any protected path (ADR-0005), and records the refusal as a finding.
- Tests for a job change only through a testing intent. The gate locks them once the reviewer has checked them; no person approves.
- Test: an implementation patch that edits `tests/`, `.github/`, `tsconfig.json`, the test runner or linter config, or the `scripts` in `package.json` is refused; the same code change without them is applied.

### J-204 A hollow implementation fails the gate
- The stub canary (ADR-0005) runs on every change to the gate or its checks, and on request.
- Test: the canary's hardcoded-value implementation is not proven and not merged. If it ever is, the run fails and the owner is told.

### J-205 No model is ever the only thing between work and main
- Merging, marking proven, and granting access are done only by the gate's code. The workflows give no model-running job write access (ADR-0004), and the consistency check fails if one does.
- Test: the consistency check fails on a fixture workflow where a job that can reach the model also has `contents: write`.
