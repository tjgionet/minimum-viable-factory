# PRD-000: The factory follows the machines-that-learn kit

Outcome: the factory's requirements and decisions trace back to the kit spec, so a reader can see which requirements the kit mandates and which records implement each one.
Kit: this PRD is the lineage for every record below. The kit is [machines-that-learn](https://github.com/tjgionet/machines-that-learn), version 0.10.2 (as named in `AGENTS.md`); the spec is [`kit/SPEC.md`](https://github.com/tjgionet/machines-that-learn/blob/main/kit/SPEC.md), read at commit `c7322f5`.

## Mandated expectations and where they land

Records mandated by the kit link back here. Where a kit expectation is interchangeable with another approach, the choice is not an ADR (see the rule in `AGENTS.md`).

| Kit expectation | Kit section | Implemented by |
|---|---|---|
| Quick Assessment questions define the minimum | [`kit/QUICK_ASSESSMENT.md`](https://github.com/tjgionet/machines-that-learn/blob/main/kit/QUICK_ASSESSMENT.md) | PRD-001 |
| Hardening: outside content is data (H1), tool allowlists (H2), credentials scoped to the job (H3) | §9 | ADR-0002, ADR-0004, ADR-0007, ADR-0012 |
| Dependencies verified before use (H4) | §9 | ADR-0009 |
| Locked tests; required verification checks (V1 to V5) | §6 | ADR-0005 |
| Code decides; LLMs propose (V6) | §10 | ADR-0004, ADR-0014 |
| Every run is traced; budgets and caps (E7, E12) | §8 | ADR-0008, ADR-0012, ADR-0015 |
| Escalations reach the owner (E13) | §8 | ADR-0015 |
| Graph, and the rule for changing decisions (E8) | §2, §5 | [`graph.md`](../graph.md), [AGENTS.md](../AGENTS.md) |
| Parallel workers are deferred (E6, H2) | §4 | PRD-001 |
| Enterprise requirements attach to every job (E14) | §2, "Enterprise requirements (E14)" | ADR-0016 |

Records not listed here are product or owner decisions. They trace to their PRD, not to the kit.
