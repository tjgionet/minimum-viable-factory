# ADR-0030: Design findings are merged, first by code, then by a reporter; the owner still decides each

Status: Accepted by the owner, 2026-12-20.

Fixes: how design findings are merged

Kit lineage: [SPEC E8, section 5 ("Duplicates"), section 1 (Reporter)](https://github.com/tjgionet/machines-that-learn/blob/main/kit/SPEC.md), [PRD-001 deferrals](../prd/PRD-001-outcome-to-proven-software.md), [ADR-0026](ADR-0026-a-design-reviewer-reads-the-screenshots.md), [ADR-0007](ADR-0007-untrusted-input-and-tool-allowlist.md).

## Context

PRD-001 defers the kit's duplicate merging and its reporter role (E8) because of "low volume". It also says to revisit a deferral when the kit's warning sign for it appears. For E8, that sign is "the same finding appears many times".

It has appeared. The design reviewer's first full run on Tic Tac Toe ([run 50671994725](https://github.com/tjgionet/minimum-viable-factory/actions/runs/50671994725)) recorded 28 findings on J-2 to J-6, but only about ten distinct issues. "No title or instructions" appears on all five jobs. "No turn indicator", "X and O told apart by colour" and "the O is pale" appear on three or four each. Each job is reviewed alone, as the kit's review is, so the same screen yields the same finding once per job. The owner would triage 28 items to make about ten decisions.

The kit's answer is section 5: "Findings with the same anchor, check type, and error signature are merged by code. The reporter merges remaining near-duplicates, keeping one and linking the others to it with `supersedes`."

## Decision

1. **E8 is no longer deferred for design findings.** Merging stays deferred for every other kind of finding, as PRD-001 says.
2. **Code merges exact duplicates first.** Two open design findings of the same product are exact duplicates when their text is the same after normalising: case, whitespace and punctuation are ignored. This is the kit's "same signature", for findings that have no anchor or check type. The earliest one is kept. Each later one is linked to it with `supersedes` and closed.
3. **A reporter merges near-duplicates.** In one metered model call, the reporter reads the open design findings that are left, as marked data, and proposes groups of findings that say the same thing. Code checks each group:
   - every finding is open and belongs to that product;
   - no finding is in two groups;
   - a group has at least two findings.
   
   Code keeps the earliest finding in each group and links the rest to it with `supersedes`. The reporter proposes; code decides. The reporter never writes, rewords, dismisses or ranks a finding.
4. **The kept finding names every job its group covered.** The owner sees one finding that lists its jobs, and nothing is lost: each merged finding stays in the records, linked to the one kept.
5. **The owner still decides each kept finding:** dismiss it with a reason, or turn it into new work. A merge is not a dismissal. If the owner thinks two findings were wrongly merged, they can dismiss the kept one and ask for a new review.
6. **The owner starts it,** as a step of the Design reviewer workflow after it records a review. Its spend counts against that run's caps.

## Alternatives

- **Review the whole product once instead of each job.** Fewer duplicates at the source, but it breaks the kit's link from a finding to the job it concerns (section 2), and the kit's per-job review. Rejected.
- **Code merging only.** Faithful to the kit's first step, but almost none of the 28 are word-for-word equal. Kept as step 2, not enough alone.
- **Let the reviewer avoid repeating itself across jobs.** That would ask a model to remember earlier calls, and to judge across jobs it doesn't see. Rejected: merging is a separate role in the kit.

## Consequences

- PRD-001's E8 deferral row narrows to "findings other than design findings".
- A new job builds this under PRD-001 once this ADR is accepted. It's a new agent role, the reporter, so its instructions and tool follow ADR-0029.
- The kit's E8 measure, the duplicate finding rate, can be computed from the `supersedes` links.

## Criteria

The rules of this decision that code checks, each with the tests that prove it (ADR-0045 point 6, J-143).

- ADR-0030-C1 Design findings are merged, by code then by a reporter [test: tests/J-110/merge-run.test.ts "the gate merges in one commit: code's exact merge, then the reporter's groups, checked again"]
