# ADR-0045: Sources are manifested by criteria, and the criterion is what is proven

Status: Proposed, 2026-12-24. Waits for the owner's acceptance.

Fixes: what is proven, and what a criterion manifests

Kit lineage: [SPEC sections 1, 2, 6, 7 and 14, version 0.12.0](https://github.com/tjgionet/machines-that-learn/blob/main/kit/SPEC.md) (machines-that-learn #9, released as v0.11.0, and #10), [ADR-0042](ADR-0042-criteria-are-graph-nodes-with-subjects-and-a-new-outcome-names-what-it-replaces.md), [ADR-0016](ADR-0016-enterprise-requirements-v1-three.md), [ADR-0044](ADR-0044-planning-agents-see-the-constraints-a-product-must-keep.md), [ADR-0041](ADR-0041-a-test-changes-only-under-a-rule-the-gate-checks.md).

## Context

The owner changed the kit itself (2026-12-24): "A job is a tranche of work delivered by a factory. It may operate in pursuit of one or more criterion." And: "deterministically provable ADRs as well as enterprise requirements and PRDs should be linked to the set of criteria that manifests it, and then linked to tests and proven with evidence." Kit 0.12.0 says so. The factory does not yet:

- **It proves jobs.** A test proves a job (`proves` test to job). J-133 and J-134 added per-criterion checks on top, but a criterion's ID belongs to its job (`J-33#2`), and nothing lets two jobs work on one criterion.
- **Enterprise requirements are not held in production.** ER-001 to ER-003 are loaded, attached and enforced only inside tests (J-601 to J-603); no workflow calls them, so no product is held to them today. Where they are checked, a synthetic per-job test `ER-n:J-m` proves the job and `enforces` the requirement; the requirement has no criteria.
- **ADR constraints reach agents only as prompt text** (ADR-0044, J-130). Several are checked by code at the gate (ADR-0005, ADR-0022, ADR-0027, ADR-0041), as refusals or as check types, but none is a source whose criteria are proven. ADR-0044 rejected checking criteria against constraints in code; this ADR supersedes that point for the constraints code can check.
- **Measures are per job only.**

## Decision

1. **Three kinds of source, one tree.** A source is a line of an outcome's Done when (from the PRD), an enterprise requirement (`enterprise/ER-n/`), or an ADR constraint marked `Checkable: yes`. Each is manifested by criteria (`serves`), each criterion proven by tests (`proves`), each test by evidence. The criterion is what is proven: every required check of every test proving it passes at its latest run, at least one exists, and no challenge on it is open (J-134's rule).
2. **Criteria belong to their source.** A criterion's ID is its source document and its place there: `PRD-008-C3`, `ER-001-C1`, `ADR-0027-C1`. A PRD lists its criteria once, each with its subject and the lines it serves; each job names the criteria it pursues (`Pursues: PRD-008-C1, PRD-008-C3`). A criterion may be pursued by more than one job. Tests name criteria by these IDs (`[PRD-008-C3]`), and a test may name any live criterion of its product.
3. **A job is a tranche of work.** It is proven when it pursues at least one criterion, every criterion it pursues is proven, every source it inherits is met or waived, and no challenge on it is open. Jobs still carry anchors and `requires`, are built tests first (ADR-0005), and their new tests must fail before their code (ADR-0039).
4. **Outcomes are graded.** A line is met when every live criterion serving it is proven, replaced when a later outcome superseded them all, unserved when none serves it. An outcome is met when every line is met or replaced and its work meets what it inherits. The product is complete when every outcome is met.
5. **Enterprise requirements and checkable constraints are sources too.** Each record gains its criteria and the check that proves them, written by its owner: for ER-001 to ER-003 the checkers in `enterprise/ER-n/`, for a checkable ADR the gate check or test it names. Code attaches each to the jobs in its scope (`inherits`, by anchors; `every-job` stays a scope), and the gate runs the checks on each product's main with the evidence of ADR-0032, so they hold in production. A waiver is for one job and one source, from its owner, with a reason and an expiry. The `enforces` edge and the synthetic `ER-n:J-m` tests go.
6. **The first checkable constraints** are those code already checks: ADR-0027 (the type check passes on main), ADR-0041 (every test change on main is allowed by a recorded rule), and ADR-0005 point 1 (tests come before code: J-122's check). ADR-0024 (a product with a UI is tested in a browser) is checkable only once "has a UI" is decided by code; until then it stays guidance. Other ADRs stay guidance, pushed into briefs and reviewed (ADR-0044).
7. **Measures per outcome as well as per job.** WO1, WO2, WO3, WO5 and WO6 are also taken per met outcome (`outcome_measures` in the kit). The product status prints both.

## Where this departs from the kit

Nowhere in intent. The kit keeps all graphs in one store; the factory keeps each product's graph in its own repository and records (ADR-0022), so a requirement's or constraint's criteria are attached and proven per product, with evidence from that product's main.

## Alternatives

- **Keep proving jobs, with criterion checks on top (J-133, J-134).** That is today; it cannot let two jobs pursue one criterion, and requirements and constraints stay outside the tree. Rejected: the kit changed.
- **Enterprise requirements keep their own `enforces` path.** Two ways to prove one thing. Rejected under the kit's 0.12.0.
- **Every ADR is a source.** Most are judgment; a criterion no code can check is not proven by evidence. Rejected: only checkable constraints, marked by a person.

## Consequences

- New jobs under PRD-001, in order, each tests first: J-135 the data model (criterion IDs by source, `Pursues:`, `serves`, `part_of`, `proves` to criteria), J-136 the proof query and one gap list (the J-128 job-level gaps go), J-137 sources beyond the PRD (requirement and constraint criteria, `inherits` by scope, waivers per job and source, the checks run on each product's main), J-138 measures per outcome, J-139 the agents (product owner proposes criteria then jobs; test writer names `[PRD-n-Cm]`; reviewer reads criteria against lines), each agent's change its own PR (ADR-0029), J-140 tictactoe's migration, J-141 the consistency fixes the audits found.
- ADR-0042 point 1 (a criterion belongs to one job) and its point 5 gap list are superseded; ADR-0016 rules 2 and 3 (an enforcing test per job) are superseded by point 5; ADR-0044's rejection of code checks is narrowed to judgment-only constraints. Each gets a superseded-by note when this is accepted.
- Locked tests that pin job-owned criteria or `enforces` (J-126, J-133, J-134, J-201's contract, J-601 to J-603) change under ADR-0041: their criteria are replaced by this ADR, with the owner's yes.
- Tictactoe's 160 criteria get PRD-owned IDs and its 425 test tags are rewritten; the gate allows the tags under `criterion-tags`.
