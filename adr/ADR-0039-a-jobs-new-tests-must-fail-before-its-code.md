# ADR-0039: A job's new tests must fail before its code; if they pass, the owner decides

Status: Accepted by the owner, 2026-12-22.

Fixes: what must fail before a job's code merges

Kit lineage: [SPEC V1 (deterministic validation), V4 (mutation testing, deferred), E10 (variant search after escaped defects, deferred); section 12, the E10 sign of a gap](https://github.com/tjgionet/machines-that-learn/blob/main/kit/SPEC.md), [ADR-0005](ADR-0005-locked-tests-and-required-checks.md), [ADR-0041](ADR-0041-a-test-changes-only-under-a-rule-the-gate-checks.md), [ADR-0032](ADR-0032-evidence-follows-the-code.md), [ADR-0033](ADR-0033-deferrals-are-revisited-by-a-check-not-by-memory.md).

## Context

A job's tests are written before its code (ADR-0005), so the work they prove is not there yet when they first run. A test that already passes then proves nothing about the job. Nothing checks this today.

- **Two escaped defects in one version (v4, 2026-12-22).**
  - J-24 was proven while the "link" icon its criterion forbids was still on the page. Its tests checked a connector's text, and the icon was an SVG with none.
  - J-27 was proven while the result banner and the play-again button were both green. Its tests compared exact colour values.
  - In both, the tests already passed on main before the job's code. J-27's code PR changed nothing that mattered.
  - Each was found only by the design reviewer, and fixed by an owner-added test and a rebuild (tictactoe #118, #124).
- **The kit's sign for E10, "variant search after escaped defects", is this.** E10 is deferred, and the interim control ("an escaped defect reopens its job") worked but only after the fact.
- **A test-writer lesson already says it:** "A check that today's page already passes proves nothing" (ADR-0029). It did not prevent either case. Instructions alone do not hold here.
- **Some early passes are genuine.** J-3's tests passed on J-2's code, because J-2 had already made the board tappable. The owner then approved counting the gate's empty code pull request as proof (#164, #165). That decision is also what let J-27 through.

## Decision

1. **The check is code.** For each job, the gate reads the per-file results of the product's `test` check at the commit that added the job's tests to main, before any of the job's code, as ADR-0032 reads them for main.
2. **At least one of the job's new test files must fail there.** That shows the tests detect the missing work. When one does, the build goes on as today.
3. **If every one of them passes, the gate merges no code for the job and asks the owner.** The check runs when the gate is about to merge the job's implementation, once that commit's `test` check has finished, so builds take no longer (the owner's choice, 2026-12-22). The gate refuses and closes the implementation's pull request, empty or not, and opens a challenge of a new kind on the job, tests passing before code, with the commit, the run and the test files. An open challenge keeps the job unproven and off the frontier until the owner acts.
4. **The owner decides, with a reason:**
   - **Replace the tests:** the tests prove nothing new. New tests that fail are added in a new file, under ADR-0041; until the test writer can do this on a send-back, the owner adds them.
   - **Accept:** earlier jobs already met the criteria, as for J-3. The owner dismisses the challenge with the reason, and the job is proven by its tests.

   Nothing decides this for the owner.
5. **Tests the owner adds to a proven job are not checked this way.** An owner-added test for an escaped defect is meant to fail on main, and it reopens the job (ADR-0032).

## Where this departs from the kit

The kit's answer to tests that do not detect anything is mutation testing (V4), which is deferred because its tooling per language is unproven. This ADR is a weaker, cheaper check on the same idea: the job's real "mutation" is the absence of its code, and the tests must notice it. It does not replace V4. V4's deferral stays, and this check is noted in its row.

## Alternatives

- **Mutation testing of every job's tests (V4).** Stronger, but needs a tool per language and long runs. Kept deferred.
- **A reviewer model judges the tests.** An opinion, not evidence (V1). Rejected.
- **Refuse every early pass.** It would block J-3's case, where the criteria were already met. Rejected: code cannot tell a genuine early pass from a weak test, so a person decides.
- **Keep the lesson in the instructions only.** That is today, and two defects escaped. Rejected.

## Consequences

- A new job under PRD-001 builds this: tests first, then the gate's check, the finding and the owner's two actions in the Product records workflow. It changes how the gate proves a job, so it follows ADR-0005 and changes no locked test. The #164/#165 path, an empty code PR as proof, is replaced by the owner's acceptance; its locked test changes under ADR-0041 if it must.
- A job whose tests pass early costs its test-writing call and one implementation call that is not merged, then waits for the owner. The owner chose this over waiting for the tests' checks before writing code, which would add about 15 minutes to every build.
- PRD-001's E10 and V4 deferral rows note this check at the next revisit.

## Criteria

The rules of this decision that code checks, each with the tests that prove it (ADR-0045 point 6, J-143).

- ADR-0039-C1 A job's new tests must fail before its code; if they pass, the owner decides [test: tests/J-122/early-pass.test.ts "the challenge keeps a job whose tests pass unproven and off the frontier, once, until the owner dismisses it"]
- ADR-0039-C2 A test changes only under a rule the gate checks [test: tests/J-125/test-change-rules.test.ts "whatever the rule: only tests, no test lost or skipped, no file removed; a new file needs no rule"]
- ADR-0039-C3 Tests that passed before the code reach the owner even when the code fails its checks [test: tests/J-132/early-pass-on-failed-check.test.ts "a failed check does not hide tests that passed before the code: the refusal is tests passing before code"]
