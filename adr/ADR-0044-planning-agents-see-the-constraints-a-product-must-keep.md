# ADR-0044: The product owner and the criteria reviewer see the constraints a product must keep

Status: Accepted by the owner, 2026-12-23.

Fixes: which constraints product planning sees

Kit lineage: [SPEC section 2 (the ADR graph: decision, constraint), section 6 (enterprise requirements, E14), and section 8 (a constraint conflict escalates to a person)](https://github.com/tjgionet/machines-that-learn/blob/main/kit/SPEC.md), [QUICK_ASSESSMENT question 11](https://github.com/tjgionet/machines-that-learn/blob/main/kit/QUICK_ASSESSMENT.md), [ADR-0016](ADR-0016-enterprise-requirements-v1-three.md), [ADR-0040](ADR-0040-planning-agents-see-the-locked-tests-they-could-conflict-with.md), [ADR-0042](ADR-0042-criteria-are-graph-nodes-with-subjects-and-a-new-outcome-names-what-it-replaces.md).

## Context

A new outcome is checked against earlier asks: the product owner and the criteria reviewer see the locked tests (ADR-0040) and, by subject, the live criteria (ADR-0042). It is not checked against constraints, the decisions and requirements a product must keep whatever its outcome says.

- **The enterprise requirements (ER-001 to ER-003) never reach product planning.** They are enforced by the gate on the factory's own patches. A product owner could propose a criterion that ER-003 forbids, such as a public endpoint, and nothing would say so before a build.
- **The ADRs that bind products never reach product planning either.** Examples: a product lives in its own repository (ADR-0022), a UI is tested in a browser (ADR-0024), and a job is proven by tests and a type check (ADR-0027). A criterion that only a person could check, or that needs a test changed outside ADR-0041's rules, gets through planning today.
- **Tic Tac Toe v7 (2026-12-23) showed the limit:** the product owner's run ([51345788564](https://github.com/tjgionet/minimum-viable-factory/actions/runs/51345788564)) read the earlier PRDs and locked tests because it chose to; it had no constraint in view at all.
- **Until 2026-12-23 no ADR named its decision,** so J-128's ADR overlap check had nothing to compare. Each ADR now has a `Fixes:` line (#353), under ADR-0042 point 6.

## Decision

1. **Every current ADR names the decision it fixes, on a `Fixes:` line under its status.** CI checks that each one has it, so a new ADR cannot leave it out, and J-128's check compares them for overlaps.
2. **An ADR that limits what any product's criteria, tests or code may do says so, on a line `Binds: products`.** Today these are ADR-0005, ADR-0009, ADR-0022, ADR-0024, ADR-0027 and ADR-0041. The rest bind only the factory.
3. **A product's constraints are computed by code:** every in-force enterprise requirement (`enterprise/*/requirement.json`) and every ADR that binds products. Each is one line: its ID, its title, and its statement or its `Fixes:` decision. There is no model choice and no similarity search.
4. **The product owner and the criteria reviewer get that list as a block in their prompt,** next to the locked tests' index.
   - The product owner writes criteria that keep every constraint.
   - The reviewer raises a challenge on any criterion that breaks one, naming the constraint's ID and how it breaks it.
5. **A constraint conflict uses the challenge J-103 already has.** The challenge holds the job off the frontier. Either the product owner changes the criteria, or the owner dismisses the challenge with a reason. That dismissal is the kit's escalation of a constraint conflict to a person. No new record, workflow or refusal is added. A waiver of an enterprise requirement is for one product (ADR-0016), and it is not built here.
6. **A CLI prints a product's constraints,** so the owner can see what planning sees.

## Alternatives

- **Let the planning agents retrieve ADRs themselves.** Rejected. Their retrieval is scoped to the product's `tests/` and `prd/` (ADR-0040). Widening it to the factory leaves reading constraints as the agent's choice, which is the gap this ADR closes.
- **Give them every ADR.** Rejected. Of 33 ADRs, 27 bind only the factory's own workings, and listing them invites challenges about rules a product cannot break.
- **Judge by code whether a criterion's words break a constraint.** Rejected. No code reads what a criterion means; what code can check of a constraint is a criterion of its own ([ADR-0045](ADR-0045-sources-are-manifested-by-criteria-and-the-criterion-is-what-is-proven.md)). Code decides which constraints apply and that they are shown; the model reads them, and the owner decides a conflict, as with locked tests (ADR-0040).

## Consequences

- New job J-130 under PRD-001. Its tests come first, then the code, then the agents' rules as their own pull request (ADR-0029).
- **This does not fully answer QUICK_ASSESSMENT question 11.** Enterprise requirements reach product planning here, and each product's main through ADR-0045. The architecture decisions that bind products reach planning only, until J-165.
- A new ADR must have a `Fixes:` line, and a `Binds: products` line where it binds products.

## Criteria

The rules of this decision that code checks, each with the tests that prove it (ADR-0045 point 6, J-143).

- ADR-0044-C1 The product owner and the criteria reviewer see the constraints a product must keep [test: tests/J-130/constraints.test.ts "with constraints the product owner's prompt has the block and its rules; without, neither"]
