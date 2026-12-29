# ADR-0055: An outcome's rules are mapped, settled and tried before it is planned

Status: Accepted by the owner when they merge it.

Fixes: what must be known about an outcome before the factory plans it

Kit lineage: [SPEC sections 2 and 5 (the graph; coverage)](https://github.com/tjgionet/machines-that-learn/blob/main/kit/SPEC.md); [ADR-0025](ADR-0025-review-rounds-are-limited-then-the-owner-decides.md), [ADR-0040](ADR-0040-planning-agents-see-the-locked-tests-they-could-conflict-with.md), [ADR-0042](ADR-0042-criteria-are-graph-nodes-with-subjects-and-a-new-outcome-names-what-it-replaces.md), [ADR-0053](ADR-0053-an-approved-outcome-starts-its-own-runs.md).

## Context

Approving an outcome starts paid work (ADR-0053). What the factory checks before that is each sentence of the outcome. How its rules act on each other is first seen when jobs are reviewed or built. The owner (2026-12-29): "contradicting mandates has caused a ton of failed tests and rework", and "others we could have caught through more thorough conflict assessment and space mapping from the outcome owner before we even start to build or plan jobs".

Pong's rules were mapped by hand that day, after two approved versions, 18 jobs and about $23. The map showed what no review, test or build had:

- **A rule nobody had asked about.** The computer lines up exactly with the ball, so it returns every ball straight down. A game that nobody plays is won with all 3 lives.
- **A side effect of a decision.** Every ball now takes the same time from top to bottom, so one at 70° moves almost 3 times as fast as a straight one. The game is for a child of 5.
- **Two rules that undo each other.** The computer never misses, and it gets faster.
- **A word with two meanings.** "Speed" was along the path in some rules and top to bottom in others.
- **The world outside the rules.** The clock runs while the game is off screen, the court is wider than some phones, and the ball followed the screen's refresh rate.

Some faults are only found by building or by feel. These were not.

## Decision

1. **Every outcome has a map of its rules before it is approved.** It names each thing that can change, the rules that control it, and where the rules meet: conflicts, gaps, and side effects, with the extremes worked out in numbers. It covers the whole product, not only what is new.
2. **The outcome owner settles every entry, and nothing is planned while one is open.** An entry names the choice, what each option causes elsewhere, and what is suggested. The owner may settle one as "find out by building". That is then a known risk, not a surprise.
3. **What can only be judged by feel is tried first.** The owner gets something to try, or says that none is needed. A trial shows options and is thrown away. It is never the product's code, and proves nothing.
4. **A conflict found later goes back to the map.** Before a rule changes, everything else it meets is checked again, and the owner sees all of it in one question.

## Alternatives

- **A longer review of each sentence.** That is today. The conversation is told to look for contradictions and extremes, and Pong's second version passed it.
- **Leave conflicts to the criteria reviewer.** It sees them after planning is paid for, one job at a time, and the owner is asked piece by piece.
- **Map only products that seem complex.** Pong seemed simple.

## Consequences

- Approval comes later, and the owner answers more before it, and less after it.
- Outcomes approved before this decision stay as they are. Their next version is mapped.
- A map lists what someone thought to look for. Building will still find some conflicts, and point 4 is for those.

## Concepts

Guidance until its rules are written as criteria with tests (ADR-0045 point 6, J-143).

- ADR-0055-K1 No outcome is planned while its map is missing or has an open entry
- ADR-0055-K2 The owner sees the side effects of a choice when they make it
- ADR-0055-K3 A conflict found while building is checked against the whole map before a rule changes
