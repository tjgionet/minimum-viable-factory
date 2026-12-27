# ADR-0045: Sources are manifested by criteria, and the criterion is what is proven

Status: Accepted by the owner, 2026-12-24. "Source" reads "mandate" ([ADR-0047](ADR-0047-mandates-and-jobs-without-proof-or-status.md) point 1).

Fixes: what is proven, and what a criterion manifests

Kit lineage: [SPEC sections 1, 2, 6, 7 and 14, versions 0.12.0 to 0.14.0](https://github.com/tjgionet/machines-that-learn/blob/v0.12.0/kit/SPEC.md) (machines-that-learn #9 and #10, released as v0.11.0 and [v0.12.0](https://github.com/tjgionet/machines-that-learn/releases/tag/v0.12.0)), [ADR-0042](ADR-0042-criteria-are-graph-nodes-with-subjects-and-a-new-outcome-names-what-it-replaces.md), [ADR-0016](ADR-0016-enterprise-requirements-v1-three.md), [ADR-0044](ADR-0044-planning-agents-see-the-constraints-a-product-must-keep.md), [ADR-0041](ADR-0041-a-test-changes-only-under-a-rule-the-gate-checks.md).

## Context

The owner changed the kit itself (2026-12-24): "A job is a tranche of work delivered by a factory. It may operate in pursuit of one or more criterion." And: "deterministically provable ADRs as well as enterprise requirements and PRDs should be linked to the set of criteria that manifests it, and then linked to tests and proven with evidence." Kit 0.12.0 says so. The factory does not yet:

- **It proves jobs.** A test proves a job (`proves` test to job). J-133 and J-134 added per-criterion checks on top, but a criterion's ID belongs to its job (`J-33#2`), and nothing lets two jobs work on one criterion.
- **Enterprise requirements are not held in production.** ER-001 to ER-003 are loaded, attached and enforced only inside tests (J-601 to J-603); no workflow calls them, so no product is held to them today. Where they are checked, a synthetic per-job test `ER-n:J-m` proves the job and `enforces` the requirement; the requirement has no criteria.
- **ADR constraints reach agents only as prompt text** (ADR-0044, J-130). Several are checked by code at the gate (ADR-0005, ADR-0022, ADR-0027, ADR-0041), as refusals or as check types, but none is a source whose criteria are proven. ADR-0044 rejected checking criteria against constraints in code; this ADR supersedes that point for the constraints code can check.
- **Measures are per job only.**

## Decision

1. **Three kinds of source, one tree.** A source is a line of an outcome's Done when (from the PRD), an enterprise requirement (`enterprise/ER-n/`), or an ADR constraint marked `Checkable: yes`. Each is manifested by criteria (`serves`), each criterion proven by tests (`proves`), each test by evidence. The criterion is what is proven: exactly one test proves it, that test proves nothing else, every required check of it passes at its latest run, and no challenge on the criterion is open. A criterion's cases are a table inside its one test (the owner, 2026-12-24).
2. **Criteria belong to their source.** A criterion's ID is its source document and its place there: `PRD-008-C3`, `ER-001-C1`, `ADR-0027-C1`; a concept's is `…-K<n>`. A source lists its criteria and concepts once, each criterion of a PRD with its subject and the lines it serves. Tests name criteria by these IDs (`[PRD-008-C3]`), and a test names exactly one live criterion of its product.
3. **A job is the content of one pass of the factory** (owner, 2026-12-24: "jobs don't need PRDs; they only need to link to criteria or concepts. Jobs may target ADRs or enterprise requirements too"). A job belongs to no PRD: it names the criteria and concepts it pursues, of any source (`Pursues: PRD-008-C1, ADR-0027-C1`), and a criterion may be pursued by more than one job. It is not proven; it is delivered, and what it pursued is proven or not (ADR-0047). A job that pursues only concepts is accepted by review: the reviewer reads its work against the concepts, and it is accepted with the reviewer's comments, unless a finding falls in one of ADR-0046's four cases, which go to the owner (owner, 2026-12-24). Jobs still carry anchors and `requires`, are built tests first (ADR-0005), and their new tests must fail before their code (ADR-0039).
4. **Outcomes are graded.** A line is met when every live criterion serving it is proven, replaced when a later outcome superseded them all, unserved when none serves it. An outcome is met when every line is met or replaced. The product is complete when every outcome is met and every enterprise requirement and binding ADR is met or waived. A line that only restates that earlier outcomes still work is culled: the proof check already holds every live criterion.
5. **Enterprise requirements and checkable constraints are sources too.** Each record gains its criteria and the check that proves them, written by its owner: for ER-001 to ER-003 the checkers in `enterprise/ER-n/`, for a checkable ADR the gate check or test it names. The gate runs the checks on each product's main with the evidence of ADR-0032, so they hold in production. Nothing holds another: each is met or unmet as itself, and no job or product criterion waits on it. A waiver is for one source and one product, from the source's owner, with a reason and an expiry.
6. **Every source is made of criteria and concepts** (owner, 2026-12-24: "an outcome like an ADR or PRD is made up of criteria, the checkable stuff, and concepts for the more squishy guidelines"; kit [v0.13.0](https://github.com/tjgionet/machines-that-learn/releases/tag/v0.13.0)). An ADR, a PRD and an enterprise requirement each list their criteria (`## Criteria`, `ADR-0027-C1 The type check passes on main`), proven by tests, and their concepts (`## Concepts`, `ADR-0031-K1 …`), guidance pushed into briefs and checked by the reviewer (ADR-0044). No flag says whether a source is checkable: one with no concepts is checkable, one with both is partly, one with only concepts is guidance. Every rule code can check is written as a criterion, not a concept ("all provable ADRs must have linked criterion and tests"). A source with neither, and a criterion no test proves, are gaps and keep the proof check red. An ADR or enterprise requirement not yet worked out lists a concept until it is, and does not count as red (owner, 2026-12-24). An ADR with criteria is checked as itself, like an enterprise requirement; one of concepts only is guidance. This holds for the ADRs that bind products (`Binds: products`), held on each product's main, and for the factory's own, held on the factory's. Most of the factory's ADRs describe code that the jobs naming them already test; those tests are the first candidates to name the ADR's criteria. ADR-0024 gets a criterion once a product declares that it has a UI.
7. **The proof check.** CI says whether the tests pass; it does not know whether every criterion has one. The gate posts the proof query's answer as a check named `proof` on every commit to a product's main and to the factory's. The gate merges a job's code only when `proof` and `test` pass; GitHub requires neither on main, since a tests-first pull request is red until its code merges. It is green only when every source is met, replaced or waived, and no criterion has more than one test and no test more than one criterion. A job's tests pull request may merge while only its own criteria are red, as it may now while only its new tests fail. A job's code is judged without the criteria it pursues, which its own tests prove, and without those that only wait to be built: no test names them, and no job that pursues them is delivered.
8. **Measures per outcome as well as per job.** WO1, WO2, WO3, WO5 and WO6 are also taken per met outcome (`outcome_measures` in the kit). The product status prints both.

## Where this departs from the kit

Nowhere in intent. The kit keeps all graphs in one store; the factory keeps each product's graph in its own repository and records (ADR-0022), so a requirement's or constraint's criteria are attached and proven per product, with evidence from that product's main.

## Alternatives

- **Keep proving jobs, with criterion checks on top (J-133, J-134).** That is today; it cannot let two jobs pursue one criterion, and requirements and constraints stay outside the tree. Rejected: the kit changed.
- **Enterprise requirements keep their own `enforces` path.** Two ways to prove one thing. Rejected under the kit's 0.12.0.
- **Every ADR is a source.** Most are judgment; a criterion no code can check is not proven by evidence. Rejected: only checkable constraints, marked by a person.

## Consequences

- New jobs under PRD-001, in order, each tests first: J-135 the data model (criterion IDs by source, `Pursues:`, `serves`, `part_of`, `proves` to criteria), J-136 the proof query and one gap list (the J-128 job-level gaps go), J-137 sources beyond the PRD (requirement and constraint criteria, the checks run on each product's main), J-138 measures per outcome, J-139 the agents (product owner proposes criteria then jobs; test writer names `[PRD-n-Cm]`; reviewer reads criteria against lines), each agent's change its own PR (ADR-0029), J-140 tictactoe's migration, J-141 the consistency fixes the audits found, J-142 the required `proof` check, J-143 every factory ADR written as criteria with tests and concepts.
- ADR-0042 point 1 (a criterion belongs to one job) and its point 5 gap list are superseded; ADR-0044's rejection of code checks is narrowed to judgment-only constraints. Each gets a superseded-by note when this is accepted.
- Locked tests that pin job-owned criteria or `enforces` (J-126, J-133, J-134, J-201's contract, J-601 to J-603) change under ADR-0041: their criteria are replaced by this ADR, with the owner's yes.
- Tictactoe's 160 criteria get PRD-owned IDs and its 425 test tags are rewritten; the gate allows the tags under `criterion-tags`.

## Criteria

The rules of this decision that code checks, each with the tests that prove it (ADR-0045 point 6, J-143).

- ADR-0045-C1 Criteria belong to their source, and jobs name the criteria they pursue [test: tests/J-135/source-criteria.test.ts "a new-shape PRD lists its criteria once, and its jobs name the criteria they pursue"]
- ADR-0045-C2 The proof query proves criteria; jobs and outcomes are computed from them [test: tests/J-136/tree-proof.test.ts "a criterion is proven when every test proving it passes; one failing test unproves only its own"]
- ADR-0045-C3 Enterprise and architecture mandates are held on every product's main [test: tests/J-137/enterprise-mandates.test.ts "the gate runs the mandates on each product's main"]
- ADR-0045-C4 Measures per outcome as well as per job [test: tests/J-138/outcome-measures.test.ts "the product status prints measures per outcome, and per delivered job from the jobs' creation"]
- ADR-0045-C5 The agents work in criteria by source [test: tests/J-139/agents-by-source.test.ts "a new-shape product gets its criteria once, by source, and jobs that pursue them"]
- ADR-0045-C6 The factory's documents agree with themselves and with kit 0.12.0 [test: tests/J-141/repo-consistency.test.ts "the factory's own documents are consistent"]
- ADR-0045-C7 The `proof` check is green only when the whole tree is [test: tests/J-142/proof-check.test.ts "green only when the whole tree is"]
- ADR-0045-C8 Every factory ADR is written as criteria with tests and concepts [test: tests/J-143/adr-mandates.test.ts "every factory ADR is written as criteria and concepts, and every criterion's tests exist"]
- ADR-0045-C9 Jobs belong to no PRD [test: tests/J-146/jobs-beside-prds.test.ts "a job sits beside the PRDs, in its own file, and may pursue criteria of any PRD"]
- ADR-0045-C10 The gate refuses a test of two criteria, and two tests of one [test: tests/J-155/one-test.test.ts "the gate refuses a test of two criteria, and two tests of one"]
- ADR-0045-C11 The proof check passes only with one test per criterion [test: tests/J-163/proof-fails.test.ts "proof passes only on a green tree with no one-test-per-criterion finding"]
