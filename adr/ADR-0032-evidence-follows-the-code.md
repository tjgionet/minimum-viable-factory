# ADR-0032: Evidence follows the code: every change re-proves every job, and what fails is flagged, with what was built on it

Status: Accepted by the owner, 2026-12-21.

Fixes: when jobs are re-proven

Kit lineage: [SPEC section 5 ("Staleness"), section 6 (V1, V5), section 7 (proof), section 5 E10 (escaped defects), section 11 ("Rework rate")](https://github.com/tjgionet/machines-that-learn/blob/main/kit/SPEC.md), [ADR-0004](ADR-0004-agents-push-branches-gate-merges.md), [ADR-0027](ADR-0027-a-product-job-is-proven-by-its-tests-and-its-type-check.md).

## Context

The gate records a product job's evidence once: when it merges that job's code. It records only that job's own tests, from that pull request's check run. After that, nothing records again. The proof query (kit section 7) reads each test's *latest* run, but for every earlier job the latest run is the one from when that job was built. Since then the code has changed many times.

That has three consequences, all seen on Tic Tac Toe v2:

- **A job stays "proven" after the code under it changes, even when it breaks.** When the J-12 tests merged (tictactoe#60), the product's `typecheck` failed on main for every job. Every proof still read as passing, because no one recorded main's run. The owner found it by reading CI.
- **Evidence from screenshots goes stale.** The design reviewer reads each job's screenshots from the run that proved it. J-10's run predates J-12 and J-13, so it reported "New Game" and "Bot wins!" after both were fixed. Six of the 17 open v2 findings were stale in this way. The kit says: "A fact is stale when its anchor has changed since the commit it was observed at. This is checked by code."
- **Nothing says what was built on a broken job.** The kit treats a proven job that is reopened as an escaped defect (E10), and counts it in the rework rate (section 11). The factory can do neither, because it never notices a reopening.

The owner's direction (2026-12-21): mark evidence failed whenever the code it rests on changes and no longer agrees with it; do it as part of the code change; and flag anything built on it.

## Decision

1. **Every change to a product's main branch re-proves every job.** CI already runs every locked test on every push to main, which takes about 4 minutes. The gate now records evidence for *every* proving test of every job from that run, against its commit:
   - **For a change the gate merges,** it records as part of the merge. Its pull request's checks ran every test, and the gate merges only when they all passed. So every job's evidence moves to the new commit, passing.
   - **For any other change to main,** the gate records from main's own CI run, pass or fail, within one sweep. That covers an owner's tests pull request, a locked-test fix, or a graph change. The sweep runs after every gate merge and on a schedule, every 30 minutes, like the outcome gate. A run already recorded is never recorded twice.
2. **Results come per test file, not per run.** The product's CI writes a machine-readable report as the `test-report` artifact:
   - Playwright's JSON reporter, plus a per-file report from `node --test`, for `integration`;
   - the compiler's error list, for `type_check`.

   The gate maps each test file to its test node:
   - A file that failed gets failing evidence.
   - A file that passed gets passing evidence.
   - A type error in a test file fails that file's `type_check`. A type error in a source file fails `type_check` for every job whose anchors include that file.
   - A failed check with no readable report fails every proving test of that check type. That is coarse, but never a false pass.

   This is a change to the product's `.github/`, so the owner makes it.
3. **A job whose latest evidence fails is no longer proven.** The proof query already does this; this ADR only feeds it current evidence. The gate also records a **regression finding** that challenges the job (kit E10, an escaped defect). The finding names the commit, the change that brought it in, and the failing test files. The job is not rebuilt automatically. The regression goes to the owner, who can:
   - send it to be rebuilt;
   - fix the test (ADR-0041);
   - revert the change.

   A regression is also counted in the rework rate.
4. **Whatever was built on a failing job is flagged.** Every job that transitively `requires` it is marked *built on unproven work*. Its own tests may still pass, so it is not unproven, but the flag shows in the records, the status page and the owner's list until the job it rests on is proven again. The frontier already never starts a job whose required jobs are not proven.
5. **Evidence that no test re-runs goes stale by code, as the kit says.** Design findings and the screenshots under them, and `human` evidence, carry the commit they were observed at. They are *stale* when any file under their job's anchors has changed since that commit.
   - A stale design finding is shown as stale. It is left out of the reporter's merging and of the owner's list until a new review confirms or supersedes it.
   - Stale `human` evidence does not count toward proof until a person records it again.
   - Because of point 1, the design reviewer reads each job's screenshots from the newest recorded run on main, not from the run that first proved the job.

## Alternatives

- **Re-record only the changed job's tests (today).** This is the gap this ADR closes.
- **Mark everything stale on every change, and re-prove on request.** That is simpler, but it produces a stale wall after every merge, and the owner can't tell real regressions from noise. Rejected: CI already runs every test on every push, so the factory should record it.
- **Re-run only the tests whose anchors changed ("progressive testing").** Rejected for proof: every job in Tic Tac Toe shares `src/`, and the full suite takes about 4 minutes. Anchor-based staleness is kept for evidence that no test re-runs (point 5).
- **Fail the job on a whole-run failure without per-file reports.** Kept only as the fallback in point 2. Alone, one broken test would unprove every job.

## Consequences

- The records grow: one evidence line per test file per check type per change to main. About 40 lines a change for Tic Tac Toe, which is fine for JSONL on the records branch.
- Proofs become current. The kit's rework rate and escaped-defects measures (WO3) can be computed for the first time.
- The owner's CI change (point 2) comes first, then a job under PRD-002 for the gate's sweep and per-file recording, then one for staleness and the "built on unproven" flag. Tests first, as usual.
- The design reviewer's "review once per proving run" check changes: a review is due when the job's newest run has screenshots that no review has read.

## Criteria

The rules of this decision that code checks, each with the tests that prove it (ADR-0045 point 6, J-143).

- ADR-0032-C1 Every change to a product's main re-proves every job [test: tests/J-111/record-main.test.ts "a passing run on main re-proves every job's test files, and recording it again writes nothing"]
- ADR-0032-C2 Stale evidence and work built on unproven jobs are flagged [test: tests/J-112/stale-findings.test.ts "after a change to src/, a finding on a job anchored at src/ is stale and one on a job anchored elsewhere is not"]
- ADR-0032-C3 A job's new tests must fail before its code; if they pass, the owner decides [test: tests/J-122/early-pass.test.ts "the challenge keeps a job whose tests pass unproven and off the frontier, once, until the owner dismisses it"]
- ADR-0032-C4 The tree is walked from an outcome's lines to evidence: criteria serve lines, tests prove criteria [test: tests/J-133/tree.test.ts "a criterion names the outcome lines it serves, and a test names the criteria it proves"]
- ADR-0032-C5 Enterprise and architecture mandates are held on every product's main [test: tests/J-137/enterprise-mandates.test.ts "the gate runs the mandates on each product's main"]
- ADR-0032-C6 A required `proof` check is green only when the whole tree is [test: tests/J-142/proof-check.test.ts "green only when the whole tree is"]
