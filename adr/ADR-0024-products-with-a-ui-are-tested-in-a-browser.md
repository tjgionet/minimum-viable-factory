# ADR-0024: Products with a user interface are tested in a real browser, with Playwright

Status: Accepted by the owner, 2026-12-19.

Fixes: how products with a user interface are tested
Binds: products

Kit lineage: [SPEC §6 (V1)](https://github.com/tjgionet/machines-that-learn/blob/main/kit/SPEC.md), [ADR-0004](ADR-0004-agents-push-branches-gate-merges.md), [ADR-0005](ADR-0005-locked-tests-and-required-checks.md), [ADR-0009](ADR-0009-dependencies-verified.md), [ADR-0022](ADR-0022-each-product-has-its-own-repository.md).

## Context

The first product, Tic Tac Toe for young children, is a web page. Its criteria are about what a child sees and taps: a board with large tap targets, a mark that appears where the child taps, a result that is announced. Unit tests run under Node can check files and logic. They cannot show that the board renders, that a tap places a mark, or that a target is big enough for a small finger. The owner asked for a tool like Playwright to test the user interface and its design as part of testing and validation.

## Decision

1. **A product with a user interface is tested in a real browser.** Its CI runs Playwright tests in headless Chromium beside its unit tests. Both are part of the product's `test` check, which the gate requires before it merges a job's code.
2. **The testing agent writes browser tests for what a person sees or does.** For a criterion about rendering, layout, size, taps or announcements, the agent writes Playwright tests (`tests/<job>/*.spec.ts`). For logic it writes unit tests (`tests/<job>/*.test.ts`). Both are the job's tests, locked once merged (ADR-0005), and the implementer never changes them.
3. **Every browser test run leaves screenshots.** CI uploads the screenshots and Playwright's report as a run artifact, so the owner can see the design as it is built.
4. **The owner adds the browser tooling.** Playwright is a development dependency of the product, pinned to an exact version with a lockfile, and its CI and configuration are owner-added files. The factory may not change a product's dependencies, CI or package files (ADR-0009, ADR-0022 point 5).
5. **The page is served by the product's own start command.** Browser tests reach the app through `npm start` on a port the configuration names, so what is tested is what a person runs.

## Alternatives

- **Unit tests only, with a DOM imitation.** Faster, but it does not render, lay out or measure, so it cannot check what the owner asked about. Rejected.
- **A person checks the UI by hand.** Rejected as the check that merges: the gate decides by recorded checks (ADR-0004). Screenshots let the owner look as well.

## Consequences

- A product's CI installs Chromium on each run, which adds about a minute.
- Jobs already tested keep their tests. For Tic Tac Toe, browser tests start with J-2, because J-1's tests were locked before this decision.
- A later step: a design reviewer that reads the screenshots and records challenges, as the criteria reviewer does (J-103).

## Criteria
- ADR-0024-C3 Products with a user interface are tested in a real browser, with Playwright [test: tests/J-106/browser-tests.test.ts "the testing agent is told to test what a person sees or taps in a real browser, with Playwright"]

The rules of this decision that code checks, each with the tests that prove it (ADR-0045 point 6, J-143).

## On products

What the gate checks on every product's main (ADR-0045 point 5, J-165).

- ADR-0024-C4 A product with a page has browser tests, run with pinned Playwright through its own start command [check: browser-tests]
