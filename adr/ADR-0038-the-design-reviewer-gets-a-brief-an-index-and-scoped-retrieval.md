# ADR-0038: The design reviewer gets a brief, an index of screenshots, and scoped retrieval

Status: Accepted by the owner, 2026-12-22.

Fixes: what context the design reviewer gets

Kit lineage: [SPEC section 5, "Context: brief, index, and retrieval (E11)"; section 12, the E11 sign of a gap](https://github.com/tjgionet/machines-that-learn/blob/main/kit/SPEC.md), [ADR-0031](ADR-0031-builders-get-a-brief-an-index-and-scoped-retrieval.md), [ADR-0026](ADR-0026-a-design-reviewer-reads-the-screenshots.md), [ADR-0033](ADR-0033-deferrals-are-revisited-by-a-check-not-by-memory.md), [ADR-0041](ADR-0041-a-test-changes-only-under-a-rule-the-gate-checks.md), [ADR-0029](ADR-0029-agent-changes-are-versioned-and-lessons-must-be-general.md).

## Context

ADR-0031 gave the test writer and the implementer a brief, an index and scoped retrieval. It left E11 deferred for the design reviewer, whose input was small and fixed. That is no longer so, and the kit's sign of a gap ("workers start with everything that might be relevant … cannot retrieve more when they need it") is what the reviewer does today:

- **It cannot ask for a screenshot.** Code sorts a job's screenshots by file name and pushes the first 8 (`MAX_SCREENSHOTS`). The rest are named in one line and never seen. Which screens the model sees is decided by alphabetical order, not by the job's criteria: a job's win screen can fall outside the 8.
- **It unpacks everything first.** Since ADR-0032, every proven job's evidence comes from the latest run on main, so all of an outcome's jobs share one run. The v4 design review (run 51085854042) unpacked every screenshot of the seven v4 jobs from that run before choosing 8 per job, passed the 200-entry cap, and was refused before any model call.
- **Most of what it unpacks is the same picture.** That run's archive holds 820 PNGs and 166 distinct images. Every `test-finished-1.png` Playwright takes is a copy of a screenshot a test saved by name. The seven v4 jobs have 258 PNGs, about 59 distinct.

Raising the cap, keeping the first N per job, or reading each job's screenshots separately would each keep the reviewer blind to what it was not handed, and would keep it unpacking what it does not read.

## Decision

1. **E11 is no longer deferred for the design reviewer.** It stays deferred for the product owner, the criteria reviewer and the reporter, whose inputs are small and fixed.
2. **The brief is pushed, computed by code, and capped as ADR-0031's is.** It holds:
   - the job, its criteria and `requires`, and the outcome with its personas;
   - the role's instructions, which are the constraints;
   - the reasons the owner gave when dismissing this product's earlier design findings, as must-know facts, so the reviewer does not raise them again.
3. **The index is pushed: one line per distinct screenshot in scope.** It is built from the archive's central directory, without unpacking anything. Each line holds:
   - the screenshot's name, which is the test's own title and project, such as phone or desktop;
   - the job it belongs to;
   - whether it is stale, meaning its run is not at the product's current main.

   Byte-identical copies are merged into one line by the CRC-32 and size the directory records, and the line keeps every name they had.
4. **Retrieval is pulled, through one read-only tool:** `view_screenshots(names)`. It returns the named images as image blocks in the tool's result (Converse accepts images there), wrapped with their names as untrusted data (ADR-0007). Only what is asked for is unpacked. The reviewer decides what to look at; code decides what it may look at.
5. **The scope is set by code.** It covers the screenshots of the job under review and of the jobs it `requires`. A request outside the scope is refused, and the refusal is shown to the reviewer and logged.
6. **The reviewer works in turns, under the run's caps.** It may look at screenshots, then record its findings with its existing tool (`record_findings`); recording ends the review. A review has at most 4 turns, and at most 8 images per turn. Each turn counts against the run's call, token and cost caps (E7). A review that ends without recording is refused, as today.
7. **Every retrieval is recorded, and every finding names what it rests on.** The gate records the screenshot names viewed with the agent's work (ADR-0029), and each finding cites the screenshots it rests on. That lets the kit's E11 measures be computed for this role:
   - preloaded context, meaning the size of the brief and index;
   - the retrieved-and-used share, meaning screenshots viewed and then cited;
   - retrieval misses.

## Where locked tests change

This is a deliberate harness change (ADR-0041). It changes what the locked J-109 tests say about how the run gets screenshots: today it unpacks a run's PNGs for the jobs it reviews and pushes them. The parts of these files that say so change, in one tests-only pull request that the owner approves, naming each test:

- `tests/J-109/design-run.test.ts`;
- `tests/J-109/design-run-ui-only.test.ts`;
- the run part of `tests/J-109/job-entries.test.ts`.

`readScreenshots`, its caps and its refusals stay as they are and keep their tests. New tests are added in new files where possible.

## Alternatives

- **Raise `MAX_ENTRIES`.** The quick fix. It keeps the drift, and cost and memory grow with the product. Rejected, as `CONTEXT_CHARS` was in ADR-0031.
- **Keep the first N screenshots of each job, or read each job separately.** Either one avoids the cap. Rejected: code still picks what the model sees by file name, and the reviewer still cannot ask for the screen a criterion is about.
- **Push every distinct screenshot.** Better than today, but about 59 images for seven jobs, most of them irrelevant to any one criterion. That is the "everything that might be relevant" sign again. Rejected.
- **Review the product once, not per job.** The latest screens, reviewed against the outcome. It would also cut the duplicate findings seen across jobs in v2 and v3. Worth a later decision; this one keeps ADR-0026's unit of review, the job.
- **Stop Playwright's automatic `test-finished` screenshots in the product.** That would cut the archive by about four fifths. It is a product configuration choice, and with the index merging copies it is not needed for this decision.

## Consequences

- PRD-001's E11 deferral row narrows to the product owner, the criteria reviewer and the reporter.
- A new job under PRD-001 builds this: a test job first, then the implementation, as usual. It changes the design reviewer's tools and instructions, so it follows ADR-0029: a new agent version, recorded on its work.
- The multi-turn conversation and the retrieval refusals are J-113's, reused. What is new is reading the archive's index without unpacking, and returning images in a tool's result.
- A review becomes two to four model calls instead of one. The brief carries no images, and the model views only the images it asks for, so the cost per review is expected to be about today's. It is measured against the v3 design review (run 50957838305, $0.27).
- The v4 design review waits for this job.

## Criteria

The rules of this decision that code checks, each with the tests that prove it (ADR-0045 point 6, J-143).

- ADR-0038-C1 The design reviewer gets a brief, an index of screenshots, and scoped retrieval [test: tests/J-121/retrieval-review.test.ts "views the screenshots it asks for, then records findings that cite them"]
