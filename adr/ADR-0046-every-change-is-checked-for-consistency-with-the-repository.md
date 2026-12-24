# ADR-0046: Every change is checked for consistency with the repository

Status: Accepted by the owner, 2026-12-24.

Fixes: how a change is checked against the rest of the repository

Kit lineage: [SPEC section 6, consistency of a change, and section 10, version 0.14.0](https://github.com/tjgionet/machines-that-learn/blob/main/kit/SPEC.md) (machines-that-learn #12, released as [v0.14.0](https://github.com/tjgionet/machines-that-learn/releases/tag/v0.14.0)), [ADR-0045](ADR-0045-sources-are-manifested-by-criteria-and-the-criterion-is-what-is-proven.md), [ADR-0033](ADR-0033-deferrals-are-revisited-by-a-check-not-by-memory.md), [ADR-0029](ADR-0029-agent-changes-are-versioned-and-lessons-must-be-general.md).

## Context

The owner asked (2026-12-24) for "a CI check that validates consistency with what's being added in the PR to the rest of the content in the repo". Two audits of the factory that night found what no check catches today:

- **Tables and references out of step:** graph.md's Decisions table listed a deleted ADR and missed thirteen; AGENTS.md and README.md cited kit 0.10.2 after 0.13.0 was out; J-106's `requires` looped with jobs that require it.
- **Text that contradicts the code:** a comment describing J-133's rule where J-134's ran; ADR-0005 still requiring the owner's approval for test changes that ADR-0041 gave to rules; ER-001 to ER-003 described as held on every job while no workflow ran them.

## Decision

1. **Code checks what code can, on every pull request and on main, and is required.** Every ID a change cites (`J-n`, `ADR-n`, `ER-n`, a criterion or concept) exists; graph.md's Jobs and Decisions tables agree with `prd/`, `jobs/` and `adr/`; `requires` forms no cycle; every source has criteria or concepts (ADR-0045 point 6); every criterion is named by a test; every PRD and job uses one shape; the kit version cited is the one the factory follows. A change is checked against the whole repository, not only against itself.
2. **A model reads the change against what it touches, and comments.** For a pull request that changes `adr/`, `prd/`, `jobs/`, `enterprise/`, AGENTS.md, README.md or an agent's instructions, a reviewer reads the diff against the documents, decisions and code it touches, and records each contradiction with its file and line, as a pull request comment.
3. **Four cases hold the change for the owner** (owner, 2026-12-24): a finding that shows a defect in the overall intent of the project; one that blocks the outcome of the pull request; one that blocks the ability to easily make a fix in the next release; or a source (a PRD, an ADR or an enterprise requirement) that the change adds or alters and that contradicts another live fact of the project. Code finds the contradictions it can, such as two live criteria of one subject that neither decides (ADR-0042, J-129); the reviewer reads for the rest. The reviewer places a finding in a case; code then holds the pull request with a failing check until the owner dismisses the finding or a fix lands. The model only escalates; it never passes a change (V6).
4. **Spend is capped.** The model half runs only on the paths in point 2, at most a set number of times a day, with its cost recorded on the run (ADR-0012, J-124); over the cap it comments that it was skipped.

## Alternatives

- **Model findings block every time.** Most findings are wording; the owner chose comments for those.
- **No model half.** Code cannot read prose against code; both audits' second halves were model findings. Rejected.

## Consequences

- New jobs under PRD-001, tests first: J-144 the code half, required on pull requests and on main; J-145 the model half, its four cases and the cap, its instructions their own pull request (ADR-0029). J-141's consistency fixes go first, so the code half starts green.

## Criteria

The rules of this decision that code checks, each with the tests that prove it (ADR-0045 point 6, J-143).

- ADR-0046-C1 Every change is checked by code for consistency with the repository [test: tests/J-144/consistency-check.test.ts "the factory passes every check, and CI runs them on pull requests and on main"]
