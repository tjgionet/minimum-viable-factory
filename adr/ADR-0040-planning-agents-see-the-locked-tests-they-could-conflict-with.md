# ADR-0040: The product owner and the criteria reviewer get an index of the product's locked tests, and retrieval

Status: Accepted by the owner, 2026-12-22.

Fixes: what context the product owner and the criteria reviewer get

Kit lineage: [SPEC section 5, "Context: brief, index, and retrieval (E11)"; section 12, the E11 sign of a gap](https://github.com/tjgionet/machines-that-learn/blob/main/kit/SPEC.md), [ADR-0031](ADR-0031-builders-get-a-brief-an-index-and-scoped-retrieval.md), [ADR-0038](ADR-0038-the-design-reviewer-gets-a-brief-an-index-and-scoped-retrieval.md), [ADR-0005](ADR-0005-locked-tests-and-required-checks.md), [ADR-0025](ADR-0025-review-rounds-are-limited-then-the-owner-decides.md), [ADR-0041](ADR-0041-a-test-changes-only-under-a-rule-the-gate-checks.md).

## Context

E11 is still deferred for the product owner and the criteria reviewer, "whose inputs are small and fixed": the outcome and the PRD. Neither sees the product's locked tests. Yet every new criterion must hold beside them: a criterion that a locked test forbids cannot be built until the owner changes that test (ADR-0041). Nothing finds such a conflict before code is written.

- **v5 of Tic Tac Toe (2026-12-22).**
  - The outcome asked for a robot's turn of about one second. A locked J-4 test required 100 to 500 ms, and fifteen others assumed a short turn. The product owner wrote the jobs, and the reviewer passed the criteria, without either knowing. The conflict was found by hand, by running the suite with a slower robot (tictactoe #125).
  - The product owner then wrote a criterion asking for a delay "drawn from a uniform or random distribution". Locked J-4 tests script `Math.random` to steer the robot, so a random delay could not pass them. J-28's code was refused twice before the owner changed the criterion (tictactoe #129, #131, #132).
- **The kit's sign of a gap for E11 is what happened:** the workers "cannot retrieve more when they need it". The facts they needed were exact (a test's name, a time limit, `Math.random`), and they were in files no planning agent could read.

## Decision

1. **E11 is no longer deferred for the product owner (proposing and revising) or the criteria reviewer.** It stays deferred for the reporter.
2. **Index (pushed):**
   - one line per locked test file on the product's main: its path, its job, and the names of the tests in it, read by code from the file;
   - one line per existing job: its id, title and criteria.

   Contents are not pushed.
3. **Retrieval (pulled):** `read_files(paths)`, scoped by code to the product's `tests/` and `prd/` on main, as ADR-0031's tool. Each read is wrapped as untrusted data and recorded with the agent's work.
4. **What they do with it:**
   - The product owner writes criteria that hold beside the locked tests. Where the outcome itself requires changing a locked test, it says so in the PRD, naming the test and why, so the owner can approve that change (ADR-0041) before any build.
   - The criteria reviewer challenges a criterion that conflicts with a locked test, naming the test. Such a challenge goes to the owner after the rounds of ADR-0025, like any other.
5. **Turns and caps** are as ADR-0031's: a few turns, each counted against the run's caps (E7).

## Alternatives

- **Push every locked test into the prompt.** Tic Tac Toe's tests are now hundreds of thousands of characters. Rejected, as in ADR-0031.
- **Find conflicts by building.** That is today: each conflict costs refused builds and owner approvals afterwards. Rejected.
- **A lesson in the product owner's instructions only.** It cannot know a test it cannot read. Rejected.

## Consequences

- PRD-001's E11 deferral row narrows to the reporter.
- A new job under PRD-001 builds this, reusing J-113's conversation and `read_files`: tests first, then code. It changes three agents' tools and instructions, so it follows ADR-0029: new versions, recorded on their work.
- Planning becomes a few calls instead of one. Its cost is small beside one refused build, which cost about $0.50 in v5.

## Criteria

The rules of this decision that code checks, each with the tests that prove it (ADR-0045 point 6, J-143).

- ADR-0040-C1 The product owner and the criteria reviewer see the product's locked tests [test: tests/J-123/planning-locked-tests.test.ts "with the index the product owner reads the locked tests, then answers; without it, one call as before"]
- ADR-0040-C2 The product owner and the criteria reviewer see the constraints a product must keep [test: tests/J-130/constraints.test.ts "with constraints the product owner's prompt has the block and its rules; without, neither"]
