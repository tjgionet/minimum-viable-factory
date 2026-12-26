# PRD-005: The factory is measured and stays within budget

Outcome: the owner can say what last month's work took and cost, and no run spends more than allowed.
Personas: P1 Owner.
Kit: E7, WO1, WO2, WO4, WO5. Quick Assessment: question 10.

## Jobs

### J-501 Runs stop at their caps and resume
- Each run enforces the caps in ADR-0012. At a cap it stops, records which cap, and leaves the frontier intact; the next run continues from it.
- Test: a fixture run with a cap of two calls stops after two, and the next run dispatches the same intent.

### J-502 Outcomes are computed, not estimated
- Every run computes, over the last 30 days: median lead time from job creation to proof (WO1), jobs proven (WO2), claim accuracy (WO4), and cost and model calls per proven job (WO5), ported from the kit's `workflow_outcomes`.
- They appear in the run summary and in `state/outcomes.jsonl`.
- Test: on fixture records, each value matches a known answer.

