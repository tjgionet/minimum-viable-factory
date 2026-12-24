# ADR-0031: The test writer and the implementer get a capped brief, an index, and scoped retrieval

Status: Accepted by the owner, 2026-12-21.

Fixes: what context the test writer and the implementer get

Kit lineage: [SPEC section 5, "Context: brief, index, and retrieval (E11)"; section 12, the E11 sign of a gap](https://github.com/tjgionet/machines-that-learn/blob/main/kit/SPEC.md), [PRD-001 deferrals](../prd/PRD-001-outcome-to-proven-software.md), [ADR-0007](ADR-0007-untrusted-input-and-tool-allowlist.md), [ADR-0029](ADR-0029-agent-changes-are-versioned-and-lessons-must-be-general.md).

## Context

PRD-001 defers E11, "Retrieval scope and index", because "small repositories fit a brief". What it does instead is: "The brief is computed by code and capped; the worker may read the repository at its branch, nothing else." Deferrals are revisited at ten proven jobs, or sooner if the kit's sign of a gap appears.

Both triggers have fired, and the interim control was never built:

- **The repository no longer fits.** `proposeStage` (src/build-job/build-job.ts) makes one model call. It pushes the job's own tests, package.json and tsconfig.json, the files under the job's anchors, and then every other test, until `CONTEXT_CHARS` (150,000 characters) is reached. What is left over is named in one line and not sent. Tic Tac Toe's tests are now 168,000 characters and its code 24,000. So an implementer today does not see about 40,000 characters of earlier jobs' tests: roughly three jobs, chosen by file order, not relevance.
- **The worker cannot read anything else.** The builder has one tool, which proposes files. There is no way to read the repository at its branch, although the deferral says it may.
- **The kit's sign of a gap (section 12, E11) is exactly what happens:** "Workers start with everything that might be relevant … cannot retrieve more when they need it."
- **The failures look like it.** In v2, three of seven jobs broke earlier jobs' locked tests through code that never saw or never used those tests:
  - J-11 removed letters that J-2's tests read (tictactoe#44);
  - J-13's endless animation broke taps in J-5, J-6 and J-10 (tictactoe#65).

  Lessons such as "read earlier jobs' tests first" (#222) cannot work for tests that were never sent.
- **The same drift appeared in the design reviewer,** and was fixed in its small form: it unpacked every screenshot before choosing a job's (#232, #233).

## Decision

1. **E11 is no longer deferred for the test writer and the implementer.** It stays deferred for the other roles, whose inputs are small and fixed: the product owner, the criteria reviewer, the design reviewer and the reporter.
2. **The brief is pushed, computed by code, and capped** at 60,000 characters (`BRIEF_CHARS`). It holds:
   - the job, its criteria, anchors and `requires`;
   - the role's instructions, which are the constraints and are always pushed;
   - package.json and tsconfig.json;
   - for the implementer, the job's own tests, which are always pushed whatever their size, as today;
   - the files under the job's anchors, while they fit.
3. **The index is pushed.** It has one line for each other file in scope: its path, its size, and the job whose tests it belongs to. It holds no contents. Files of the brief that did not fit are listed there too, so nothing is silently missing.
4. **Retrieval is pulled, through one read-only tool:** `read_files(paths)`, which returns the named files from the snapshot the build started from, wrapped as untrusted data (ADR-0007). The builder decides what to read; code decides what it may read.
5. **The scope is set by code.** It covers the files under the job's anchors and the anchors of the jobs it `requires`. It also covers every locked test: they all must pass, and on a product like Tic Tac Toe every job shares `src/`. A read outside the scope is refused, and the refusal is shown to the builder and logged. Nothing in `.github/`, the records branch, or any other repository is in scope.
6. **The builder works in turns, under the run's caps.** It may read, then propose files with its existing tool; proposing ends the stage. A stage has at most 6 turns (`BUILD_TURNS`), and each turn counts against the run's call, token and cost caps (E7). A stage that ends without proposing is refused, as today.
7. **Every retrieval is recorded.** The gate records the paths read with the agent's work (the `agent-work` record of ADR-0029). That lets the kit's E11 measures be computed:
   - preloaded context per intent (the size of the brief and index);
   - retrieved-and-used share;
   - retrieval misses, read against the locked tests a refused patch broke.

## Alternatives

- **Raise `CONTEXT_CHARS`.** This is the quick fix, and it keeps the drift. Cost per build would grow with the product, and material the task does not need "costs tokens, distracts the model, can carry stale or wrong facts, and widens the surface for injected instructions" (SPEC E11). Rejected.
- **Choose files by similarity to the job.** Rejected under "exact before similar" (SPEC E11.7): the identifiers that matter here are exact, such as a test ID, a data attribute, or a file path.
- **Run fewer tests per build ("progressive testing").** Rejected: every locked test still runs on every build. That is the regression guarantee, and it takes about 4 minutes. What becomes progressive is what the model reads, not what CI runs.
- **Digests of earlier jobs' tests in the index,** for example each test's name and the test IDs and attributes it reads. Worth adding later, if the retrieval-misses measure shows the index is too thin. Not part of this decision.

## Consequences

- PRD-001's E11 deferral row narrows to "roles other than the test writer and the implementer".
- A new job under PRD-001 builds this: a test job first, then the implementation, as usual. It changes the two roles' tools and instructions, so it follows ADR-0029: new agent versions, recorded on their work.
- A build becomes several model calls instead of one. The brief is smaller, so the cost per call falls; whether a build costs more or less overall is measured, and reported against the J-10 to J-13 builds.
- The model-call layer must support a tool-use conversation with several turns. Today each role makes a single call. This is the main build risk.
- Related, and not decided here: PRD-001 also says every deferral is revisited at ten proven jobs. That has happened only for E8 (ADR-0030), and the factory has proven many more than ten jobs. A separate proposal can make that revisit a check run by code, so drift like this one is caught when it starts, not after it causes failures.

## Criteria

The rules of this decision that code checks, each with the tests that prove it (ADR-0045 point 6, J-143).

- ADR-0031-C1 The test writer and the implementer get a brief, an index and scoped retrieval [test: tests/J-113/brief.test.ts "the scope is the job's anchors, the anchors of the jobs it requires, every test, and the package files"]
- ADR-0031-C2 Model conversations use prompt caching, and the meter prices cached tokens [test: tests/J-116/cache-pricing.test.ts "a reply with cached tokens counts all of them and costs what the price table says"]
- ADR-0031-C3 The design reviewer gets a brief, an index of screenshots, and scoped retrieval [test: tests/J-121/retrieval-review.test.ts "views the screenshots it asks for, then records findings that cite them"]
- ADR-0031-C4 The product owner and the criteria reviewer see the product's locked tests [test: tests/J-123/planning-locked-tests.test.ts "with the index the product owner reads the locked tests, then answers; without it, one call as before"]
