# ADR-0027: A product job is proven by its tests and its type check; product review is deferred, with a reason

Status: Accepted by the owner, 2026-12-20.

Fixes: what proves a product job
Binds: products

Kit lineage: [SPEC section 6 (required checks)](https://github.com/tjgionet/machines-that-learn/blob/main/kit/SPEC.md), [ADR-0005](ADR-0005-locked-tests-and-required-checks.md), [ADR-0009](ADR-0009-dependencies-verified.md), [ADR-0022](ADR-0022-each-product-has-its-own-repository.md), [ADR-0024](ADR-0024-products-with-a-ui-are-tested-in-a-browser.md).

## Context

The kit makes static analysis, a type check and review required checks for every job (SPEC section 6), and ADR-0005 does the same for this factory's own jobs. A product job, though, is proven by one check type only: the product's `test` check, recorded as `integration` (`src/build-job/product-jobs.ts`, `PRODUCT_CHECKS`). Tic Tac Toe has no type check at all: it has no TypeScript compiler, and its code runs only after its types are stripped. A type error that no test reaches is merged and proven.

## Decision

1. **A product written in TypeScript has a type check, and a job is not proven without it.** The product's CI runs the compiler with no output as a separate check named `typecheck`, and the gate records it as `type_check` evidence beside `integration`. Both are required for a product job to be proven.
2. **The owner adds it.** The compiler is a pinned development dependency with a lockfile, and its configuration and CI step are owner-added files, as with Playwright (ADR-0024 point 4, ADR-0009).
3. **Static analysis beyond the type check, and review of a product job's proof, are deferred.** They are added to PRD-001's deferral table with a reason and the owner, as the kit's H2 asks. The reason: the type check catches what this product's code gets wrong today, and a proof reviewer needs a first rule set to check against.

## Alternatives

- **Keep `integration` only.** Rejected: it leaves a required kit check missing with no record of it.
- **Type-check inside the `test` check.** Simpler, but a failure would then be recorded as a failed test, and the proof query could not tell the two apart.

## Consequences

- Jobs already proven stay proven by the evidence recorded for them. The type check applies from the next job, and the owner may re-run it on main to backfill.
- The gate waits for one more check before it merges a job's code.

## Criteria

The rules of this decision that code checks, each with the tests that prove it (ADR-0045 point 6, J-143).

- ADR-0027-C1 A product job is proven by its tests and its type check [test: tests/J-108/typecheck-evidence.test.ts "a merged job's typecheck is recorded as type_check evidence, and the job is proven only with both"]
- ADR-0027-C2 Every change to a product's main re-proves every job [test: tests/J-111/record-main.test.ts "a passing run on main re-proves every job's test files, and recording it again writes nothing"]
