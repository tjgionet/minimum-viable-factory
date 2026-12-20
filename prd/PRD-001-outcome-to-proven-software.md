# PRD-001: An outcome becomes proven, merged software

Outcome: the owner commits an outcome, and the factory delivers working software for it, every job proven by code, with no human writing the code.
Personas: P1 Owner.
Kit: E1, E3, E7. Quick Assessment: the precondition for all eleven.

Version 1 builds TypeScript projects on Node.js, with packages from npm (ADR-0009). Each product lives in its own repository, named in the outcome file, and holds its own PRD graph (ADR-0022).

## Jobs

### J-101 Outcomes are files the owner commits
- An outcome is a Markdown file in `outcomes/` with a title, the personas it serves, and what done looks like.
- The factory reads outcomes only from `outcomes/` on `main`. An outcome in an issue, comment, or pull request from anyone is ignored.
- Test: a workflow run with an outcome only in an issue creates no jobs; the same text committed to `outcomes/` creates them.

### J-102 The product owner breaks an outcome into jobs with acceptance criteria
- For a new outcome, the product owner agent proposes jobs, each with acceptance criteria, `requires` edges, and the files or modules it will touch (its anchors). It writes them as a patch to `graph.md` and `prd/` in the product repository the outcome names, never to this repository's graph (ADR-0022).
- Code checks the proposal before the gate applies it: every job has at least one criterion, every `requires` target exists, there are no cycles, and IDs are new.
- The owner approves the outcome; the gate merges the change that adds its jobs. No job is dispatched before that merge.
- Test: a proposal with a cycle, a missing criterion, or a reused ID is refused with the reason; so is an outcome that names no product repository, or one the gate has not been granted, and a proposal that would change this repository's graph.

### J-103 The reviewer checks criteria for what they leave out
- Before tests are written, the reviewer reads each new job's criteria against its outcome and personas and records any missing behavior, edge case, or failure path as a challenge (E1).
- A job with an open challenge is not dispatched for testing until the product owner resolves it or the owner dismisses it with a reason.
- Test: a job whose criteria omit an obvious failure path from a fixture outcome gets a challenge; with the path added, it does not.

### J-104 The coordinator chooses the next intent by code
- After every result, code computes the frontier from the product's graph: unproven jobs whose `requires` are all proven and merged, with no open challenge, and not over their attempt limit.
- It ranks them by `requires` depth, then priority, and dispatches the top one as one intent (one at a time in version 1).
- The worker's brief is assembled by code: the intent, its criteria, its anchors, the ADRs that constrain it, the owner's hints for it, and the facts recorded on its anchors that are not stale. It has a size cap.
- Test: on a fixture graph, the frontier and the chosen intent match known answers; a stale fact is not in the brief.

### J-105 One intent fits one claim
- A worker that cannot finish within its claim records what it learned as facts, releases the claim, and the coordinator asks the product owner to split the job.
- Test: a fixture intent that exceeds the turn cap ends with facts written and a split request, not a partial merge.

### J-110 Design findings are merged, by code then by a reporter (ADR-0030)
- Code merges a product's open design findings that say the same thing word for word (ignoring case, whitespace and punctuation): it keeps the earliest and links each later one to it with `supersedes`.
- A reporter reads the remaining open design findings as marked data, in one metered model call, and proposes groups that say the same thing; code checks each group (open findings of that product, each in at most one group, at least two in a group) and merges it the same way. The reporter never rewords, dismisses or ranks a finding.
- A kept finding lists every job its merged findings were on; a merge is not a dismissal, and the owner decides each kept finding.
- Test: five findings saying "no turn indicator" in different words on five jobs become one, listing the five jobs; a group naming a closed finding, or one finding twice, is refused and nothing is merged.

### J-106 A first real outcome is proven end to end
- The factory takes `outcomes/0001-example.md`, a small TypeScript command-line tool with at least three jobs in its own product repository, and proves every job and merges it there, with no code written by a person.
- Test: the run's record shows every job proven by the proof query, every merge made by the gate, and no commit to the target's source by a person.

### J-107 Every agent's work records its version (ADR-0029)
- An agent's version is the SHA-256 of its role, its pinned model, its instructions and its tool definitions, computed by code; any change to one of them changes it.
- A build's tests and code pull requests, a review's record and a revision's patch each carry the version of the agent that made them, and the gate writes it into the product's records.
- Test: two builds with instructions that differ by one character record different versions; the same inputs record the same version.

### J-108 A product job is proven by its tests and its type check (ADR-0027)
- A product's CI has a `typecheck` check beside `test`; the gate merges a job's code only when both succeeded, and records the `typecheck` run as `type_check` evidence for each of the job's test files.
- The proof query requires `integration` and `type_check` for a product job. A job proven before its product had a type check is proven again once a passing `typecheck` run on main is recorded for it.
- Test: a merged job with a failing or missing `typecheck` is not proven; with a passing one it is.

### J-109 A design reviewer reads a proven UI job's screenshots (ADR-0026)
- For a job the proof query says is proven, the reviewer reads the screenshots of the run named in its evidence, with the job's criteria and the outcome's personas, all as marked data, in one metered model call.
- What it finds is recorded in the product's records as a design finding that waits for the owner, who dismisses it with a reason; a finding never makes a job unproven. A job is read again only when new evidence is recorded for it.
- An expired artifact or a run with no screenshots is a refusal, not a pass. The owner starts the reviewer.
- Test: a fixture job's screenshots and criteria produce recorded findings; the job stays proven; a second run with the same evidence makes no model call.

## Minimum definition

1. Version 1 is done when the factory proves one real outcome end to end (PRD-001) and gives a safe answer, with evidence, to all eleven Quick Assessment questions. The answers are recorded in `assessment/quick-assessment-v1.md` by the owner, in the form the kit's report template uses.
2. Stop-ship questions (2 to 6) are built first, before anything that makes the factory faster.
3. Everything below is deferred. Each is a control the kit expects that version 1 leaves off, recorded here as H2 requires: a reason and an owner.

| Deferred | Kit | Why it can wait | What version 1 does instead |
|---|---|---|---|
| Parallel workers and the overlap check | E6 | One worker at a time is slower, not less safe. | The coordinator dispatches one intent at a time. |
| Follow-up rules from new facts | E2 | Needs a body of facts first. | The coordinator re-ranks after every result; follow-ups are added by hand. |
| Coverage-driven ranking | E5 | Ranking by dependency and priority is enough for small outcomes. | Rank by `requires` order, then priority. |
| Ensembles for stuck jobs | E9 | Needs failure history. | After three failed attempts, escalate to the owner. |
| Variant search after escaped defects | E10 | Needs escaped defects. | An escaped defect reopens its job and is escalated. |
| Retrieval scope and index | E11 | Small repositories fit a brief. | The brief is computed by code and capped; the worker may read the repository at its branch, nothing else. |
| Duplicate merging and reporter role, for findings other than design findings | E8 | Low volume. Design findings are merged (ADR-0030, J-110). | Findings are listed as they come. |
| Ranked, batched escalations | E13 | One owner, low volume. | Escalations go to one open issue, newest first. |
| Mutation testing as a required check | V4 | Tooling per language is unproven (kit roadmap item 3). | Advisory: run where a tool works, recorded, not blocking. |
| Agent evaluation sets per role | V7 | Needs past intents with known results. | Each role's model is pinned. Agent versions are not yet recorded on its work; ADR-0029 records them, so a later evaluation can find what each version did. |
| Static analysis and proof review for product jobs | V1, V5 | The type check (ADR-0027) catches what product code gets wrong today; a proof reviewer needs a first rule set. | A product job is proven by its tests (and, under ADR-0027, its type check). |

Owner of every deferral: the repository owner. Each one is revisited when the factory has proven ten jobs, or sooner if its sign of a gap (kit SPEC section 12) appears.

## Consequences

- Version 1 is slower than the kit's full design, and fully as honest: nothing on the deferred list weakens questions 1 to 7.
- The deferral list is the version 2 backlog. Removing an item means building it and changing this PRD.
