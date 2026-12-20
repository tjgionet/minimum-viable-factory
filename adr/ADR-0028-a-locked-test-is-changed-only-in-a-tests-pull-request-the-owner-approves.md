# ADR-0028: A locked test is changed only in a tests pull request the owner approves, which says why

Status: Proposed, 2026-12-20. Only the owner accepts it.

Kit lineage: [SPEC section 6 ("tests change only through a testing intent")](https://github.com/tjgionet/machines-that-learn/blob/main/kit/SPEC.md), [ADR-0005](ADR-0005-locked-tests-and-required-checks.md).

## Context

Locked tests are what make proof mean something: the implementer can never change them (ADR-0005). The kit allows a test to change only through a new testing intent with its own claim. ADR-0005 expects the same, with the owner's approval.

On Tic Tac Toe, locked tests were sometimes wrong, and no testing intent existed to fix them:

- tests written before the bot existed assumed an empty board after the child's move;
- a J-4 test contradicted itself about who could win;
- tests that depended on random numbers or timing failed at random.

Changes to the factory's own harness also broke locked tests, such as the expected tool request once tool use became strict. Each time, a person changed the test in a tests pull request, after the owner approved that specific change in writing. This ADR makes that the rule, until a testing intent can do it.

## Decision

1. **A locked test changes only in a pull request that touches nothing but tests.** It is never part of an implementation pull request (ADR-0005 still holds).
2. **The owner approves each change before it is merged.** The pull request names each locked test it changes and says why: the test is wrong (how), or a deliberate harness change requires it (which).
3. **Adding a new test file is preferred to changing a locked one.** When a gap can be closed by a new test, the locked test is left alone.
4. **The job's proof is recomputed.** Any evidence recorded against the old test stays in the records. The job is proven again only by a passing run of the changed tests.

## Alternatives

- **A testing intent, as the kit says.** This is the target. It needs the testing agent to take an owner's finding as its input, which it cannot do yet.
- **Never change a locked test; write a new job instead.** This leaves a wrong test blocking its job forever.

## Consequences

- Every change to a locked test is in git history, with the owner's reason.
- When a testing intent can take an owner's finding, a new ADR replaces this one.
