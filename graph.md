# Graph

The PRD and ADR graph for the minimum viable factory. Edge meanings follow the machines-that-learn kit (SPEC section 2). Until the factory runs, this file is the graph; afterwards it is the human-readable view of the PRD and ADR graphs, and the exploration graph lives in `state/`.

## Personas

| ID | Persona | Wants |
|---|---|---|
| P1 | Owner | To hand the factory an outcome and get software they can trust, without reviewing every line, within a budget they set. |
| P2 | Enterprise requirement owner | To write a requirement once and know every job meets it. |

## Outcomes

| ID | Outcome | Quick Assessment | Kit |
|---|---|---|---|
| [PRD-001](prd/PRD-001-outcome-to-proven-software.md) | An outcome becomes proven, merged software | precondition | E1, E3, E7 |
| [PRD-002](prd/PRD-002-code-decides-done.md) | Code decides what is done | 1, 2, 3, 4 | V1, V2, V3, V6 |
| [PRD-003](prd/PRD-003-cannot-be-steered.md) | Cannot be steered by content, strangers, or packages | 5, 6, 7 | H1, H2, H3, H4 |
| [PRD-004](prd/PRD-004-learns-and-can-be-replayed.md) | Learns as it goes, and every run can be replayed | 8, 9 | E4, E12 |
| [PRD-005](prd/PRD-005-measured-and-budgeted.md) | Measured and within budget | 10 | E7, WO1, WO2, WO4, WO5 |
| [PRD-006](prd/PRD-006-enterprise-requirements.md) | Enterprise requirements reach every job | 11 | E14 |
| [PRD-007](prd/PRD-007-owner-console.md) | The owner drives the factory from one page | adds no new authority | V6, H1, H3, E7, E12 |

## Jobs

Status is a cache. Until the factory runs, a job is marked proven here only with a link to its passing check run (AGENTS.md, Bootstrapping).

| Job | Title | Requires | Constrained by | Status |
|---|---|---|---|---|
| J-303 | Only the owner can start anything | | ADR-0002 | proven ([CI run](https://github.com/tjgionet/minimum-viable-factory/actions/runs/49122147113/job/151105654053), [#2](https://github.com/tjgionet/minimum-viable-factory/pull/2), [#3](https://github.com/tjgionet/minimum-viable-factory/pull/3)) |
| J-304 | Credentials scoped to the job that needs them | J-303 | ADR-0002, ADR-0004 | proven ([CI run](https://github.com/tjgionet/minimum-viable-factory/actions/runs/49122410560/job/151106480378), [#4](https://github.com/tjgionet/minimum-viable-factory/pull/4), [#5](https://github.com/tjgionet/minimum-viable-factory/pull/5)) |
| J-306 | The agent access stack exists; only agent jobs on main can use it | J-304 | ADR-0012, ADR-0021, ADR-0015 | proven ([CI run](https://github.com/tjgionet/minimum-viable-factory/actions/runs/50397776121/job/155492085254), [\#6](https://github.com/tjgionet/minimum-viable-factory/pull/6), [\#7](https://github.com/tjgionet/minimum-viable-factory/pull/7), [\#76](https://github.com/tjgionet/minimum-viable-factory/pull/76), [\#77](https://github.com/tjgionet/minimum-viable-factory/pull/77); [model reply](https://github.com/tjgionet/minimum-viable-factory/actions/runs/50390008197), [other branch refused](https://github.com/tjgionet/minimum-viable-factory/actions/runs/50396569788), [other identity refused](https://github.com/tjgionet/factory-oidc-scratch/actions/runs/50396826209)) |
| J-201 | The proof query decides proven | | — | proven ([CI run](https://github.com/tjgionet/minimum-viable-factory/actions/runs/49264852134/job/151567808606), [#18](https://github.com/tjgionet/minimum-viable-factory/pull/18), [#19](https://github.com/tjgionet/minimum-viable-factory/pull/19)) |
| J-202 | Validators record evidence; reports are not evidence | J-201 | ADR-0004, ADR-0005 | proven ([CI run](https://github.com/tjgionet/minimum-viable-factory/actions/runs/49274764043/job/151601923013), [#22](https://github.com/tjgionet/minimum-viable-factory/pull/22), [#23](https://github.com/tjgionet/minimum-viable-factory/pull/23)) |
| J-203 | Tests are locked by path | J-202 | ADR-0004, ADR-0005 | proven ([CI run](https://github.com/tjgionet/minimum-viable-factory/actions/runs/49279505425/job/151618338344), [\#25](https://github.com/tjgionet/minimum-viable-factory/pull/25), [\#26](https://github.com/tjgionet/minimum-viable-factory/pull/26)) |
| J-205 | No model is the only thing between work and main | J-304, J-202 | ADR-0004 | proven ([CI run](https://github.com/tjgionet/minimum-viable-factory/actions/runs/49287293547/job/151645244087), [\#28](https://github.com/tjgionet/minimum-viable-factory/pull/28), [\#29](https://github.com/tjgionet/minimum-viable-factory/pull/29)) |
| J-204 | A hollow implementation fails the gate | J-203 | ADR-0005 | proven ([CI run](https://github.com/tjgionet/minimum-viable-factory/actions/runs/49288127287/job/151648144090), [\#31](https://github.com/tjgionet/minimum-viable-factory/pull/31), [\#32](https://github.com/tjgionet/minimum-viable-factory/pull/32)) |
| J-301 | Outside content reaches agents only as marked data | J-306 | ADR-0007 | open |
| J-302 | Each role has a tool allowlist | J-301 | ADR-0007 | open |
| J-401 | Workers write back facts | J-202 | — | proven ([CI run](https://github.com/tjgionet/minimum-viable-factory/actions/runs/49293233065/job/151665818741), [\#50](https://github.com/tjgionet/minimum-viable-factory/pull/50), [\#51](https://github.com/tjgionet/minimum-viable-factory/pull/51)) |
| J-403 | Every agent call leaves a complete trace | J-302 | ADR-0008 | open |
| J-501 | Runs stop at their caps and resume | J-201 | ADR-0012 | proven ([CI run](https://github.com/tjgionet/minimum-viable-factory/actions/runs/49294027540/job/151668560048), [\#53](https://github.com/tjgionet/minimum-viable-factory/pull/53), [\#54](https://github.com/tjgionet/minimum-viable-factory/pull/54)) |
| J-101 | Outcomes are files in `outcomes/`, approved by the owner, merged through the gate | J-303 | ADR-0002 | proven ([CI run](https://github.com/tjgionet/minimum-viable-factory/actions/runs/49290195389/job/151655331367), [\#41](https://github.com/tjgionet/minimum-viable-factory/pull/41), [\#42](https://github.com/tjgionet/minimum-viable-factory/pull/42)) |
| J-102 | Product owner breaks an outcome into jobs, in the product's own graph | J-101, J-302 | ADR-0022, ADR-0023 | proven ([CI run](https://github.com/tjgionet/minimum-viable-factory/actions/runs/50501215816/job/155824772169), [\#112](https://github.com/tjgionet/minimum-viable-factory/pull/112), [\#113](https://github.com/tjgionet/minimum-viable-factory/pull/113), [\#119](https://github.com/tjgionet/minimum-viable-factory/pull/119), [\#120](https://github.com/tjgionet/minimum-viable-factory/pull/120), [\#123](https://github.com/tjgionet/minimum-viable-factory/pull/123), [\#124](https://github.com/tjgionet/minimum-viable-factory/pull/124), [\#126](https://github.com/tjgionet/minimum-viable-factory/pull/126), [\#127](https://github.com/tjgionet/minimum-viable-factory/pull/127), [\#128](https://github.com/tjgionet/minimum-viable-factory/pull/128), [\#129](https://github.com/tjgionet/minimum-viable-factory/pull/129); live 2026-12-19: [product-owner run](https://github.com/tjgionet/minimum-viable-factory/actions/runs/50501298232) proposed PRD-001 with 6 jobs for outcomes/tic-tac-toe.md in one metered Bedrock call ($0.0126), and the gate merged them into tjgionet/tictactoe as [tictactoe\#1](https://github.com/tjgionet/tictactoe/pull/1)) |
| J-103 | Reviewer checks criteria for what they leave out | J-102 | ADR-0005 | open |
| J-104 | Coordinator chooses the next intent by code | J-201, J-401 | PRD-001 | proven ([CI run](https://github.com/tjgionet/minimum-viable-factory/actions/runs/49294911237/job/151671607208), [\#56](https://github.com/tjgionet/minimum-viable-factory/pull/56), [\#57](https://github.com/tjgionet/minimum-viable-factory/pull/57)) |
| J-105 | One intent fits one claim | J-104, J-501 | PRD-001 | proven ([CI run](https://github.com/tjgionet/minimum-viable-factory/actions/runs/49296840675/job/151678376331), [\#64](https://github.com/tjgionet/minimum-viable-factory/pull/64), [\#65](https://github.com/tjgionet/minimum-viable-factory/pull/65)) |
| J-402 | Facts reach later work; stale ones do not | J-104 | — | proven ([CI run](https://github.com/tjgionet/minimum-viable-factory/actions/runs/49295277437/job/151672884005), [\#59](https://github.com/tjgionet/minimum-viable-factory/pull/59), [\#59](https://github.com/tjgionet/minimum-viable-factory/pull/59)) |
| J-305 | Dependencies verified before merge | J-202 | ADR-0009 | proven ([CI run](https://github.com/tjgionet/minimum-viable-factory/actions/runs/49291128441/job/151658540096), [\#44](https://github.com/tjgionet/minimum-viable-factory/pull/44), [\#45](https://github.com/tjgionet/minimum-viable-factory/pull/45)) |
| J-601 | Requirements attach to every job by code | J-201 | ADR-0016 | proven ([CI run](https://github.com/tjgionet/minimum-viable-factory/actions/runs/49288869592/job/151650724376), [\#34](https://github.com/tjgionet/minimum-viable-factory/pull/34), [\#35](https://github.com/tjgionet/minimum-viable-factory/pull/35)) |
| J-602 | Inherited requirements are part of proof | J-601 | ADR-0016 | proven ([CI run](https://github.com/tjgionet/minimum-viable-factory/actions/runs/49289363062/job/151652417057), [\#37](https://github.com/tjgionet/minimum-viable-factory/pull/37), [\#38](https://github.com/tjgionet/minimum-viable-factory/pull/38)) |
| J-603 | Three requirements ship with version 1 | J-602, J-305 | ADR-0009, ADR-0016 | proven ([CI run](https://github.com/tjgionet/minimum-viable-factory/actions/runs/49292411882/job/151662978566), [\#47](https://github.com/tjgionet/minimum-viable-factory/pull/47), [\#48](https://github.com/tjgionet/minimum-viable-factory/pull/48)) |
| J-404 | A run can be replayed from its records | J-403 | ADR-0008 | open |
| J-502 | Outcomes are computed, not estimated | J-201, J-501 | ADR-0012 | proven ([CI run](https://github.com/tjgionet/minimum-viable-factory/actions/runs/49297532519/job/151680830384), [\#67](https://github.com/tjgionet/minimum-viable-factory/pull/67), [\#68](https://github.com/tjgionet/minimum-viable-factory/pull/68)) |
| J-503 | Escalations reach the owner | J-104 | ADR-0002, ADR-0015 | proven ([CI run](https://github.com/tjgionet/minimum-viable-factory/actions/runs/49296085960/job/151675751863), [\#61](https://github.com/tjgionet/minimum-viable-factory/pull/61), [\#62](https://github.com/tjgionet/minimum-viable-factory/pull/62)) |
| J-700 | The console stack exists; each function holds only what it needs | J-306 | ADR-0014, ADR-0015, ADR-0021 | open |
| J-701 | Only the owner can sign in | J-700 | ADR-0015, ADR-0021 | open |
| J-702 | The product owner conversation is live and can only draft | J-701, J-102 | ADR-0012, ADR-0021 | proven ([CI run](https://github.com/tjgionet/minimum-viable-factory/actions/runs/50423156578/job/155578148970), [\#85](https://github.com/tjgionet/minimum-viable-factory/pull/85), [\#87](https://github.com/tjgionet/minimum-viable-factory/pull/87), [\#90](https://github.com/tjgionet/minimum-viable-factory/pull/90), [\#91](https://github.com/tjgionet/minimum-viable-factory/pull/91), [\#96](https://github.com/tjgionet/minimum-viable-factory/pull/96), [\#97](https://github.com/tjgionet/minimum-viable-factory/pull/97), [\#98](https://github.com/tjgionet/minimum-viable-factory/pull/98), [\#99](https://github.com/tjgionet/minimum-viable-factory/pull/99); live: the owner's first console conversation streamed through Bedrock and was saved as a draft, 2026-12-19) |
| J-703 | Approving an outcome opens a pull request; the gate merges it | J-702, J-101 | ADR-0014 | proven ([CI run](https://github.com/tjgionet/minimum-viable-factory/actions/runs/50437281578/job/155624851992), [\#107](https://github.com/tjgionet/minimum-viable-factory/pull/107), [\#108](https://github.com/tjgionet/minimum-viable-factory/pull/108), [\#110](https://github.com/tjgionet/minimum-viable-factory/pull/110), [\#111](https://github.com/tjgionet/minimum-viable-factory/pull/111), [\#116](https://github.com/tjgionet/minimum-viable-factory/pull/116), [\#117](https://github.com/tjgionet/minimum-viable-factory/pull/117); live 2026-12-19: the owner approved an outcome in the console, pusher opened [\#109](https://github.com/tjgionet/minimum-viable-factory/pull/109) with exactly the approved file, and the gate merged it without a person in [gate run](https://github.com/tjgionet/minimum-viable-factory/actions/runs/50437328319)) |
| J-704 | Run links to GitHub's own Run page | J-701 | ADR-0002, ADR-0014 | proven ([CI run](https://github.com/tjgionet/minimum-viable-factory/actions/runs/50406380168/job/155521594352), [\#84](https://github.com/tjgionet/minimum-viable-factory/pull/84), [\#86](https://github.com/tjgionet/minimum-viable-factory/pull/86)) |
| J-705 | The page shows the factory's status from its records | J-701, J-403, J-502 | ADR-0021 | open |
| J-706 | The result is presented when an outcome is proven | J-705 | ADR-0021 | open |
| J-707 | Console spend is capped and every call is traced | J-702 | ADR-0012, ADR-0021 | proven ([CI run](https://github.com/tjgionet/minimum-viable-factory/actions/runs/50427507116/job/155592593838), [\#102](https://github.com/tjgionet/minimum-viable-factory/pull/102), [\#103](https://github.com/tjgionet/minimum-viable-factory/pull/103), [\#104](https://github.com/tjgionet/minimum-viable-factory/pull/104), [\#105](https://github.com/tjgionet/minimum-viable-factory/pull/105); live 2026-12-19: four calls each left a complete trace line and the day's count matched their tokens; at the cap, a chat was refused with spend_cap and no model call) |
| J-107 | Every agent's work records its version | J-102, J-103 | ADR-0029 | proven ([CI run](https://github.com/tjgionet/minimum-viable-factory/actions/runs/50681162120), [\#190](https://github.com/tjgionet/minimum-viable-factory/pull/190)–[\#193](https://github.com/tjgionet/minimum-viable-factory/pull/193), [\#217](https://github.com/tjgionet/minimum-viable-factory/pull/217), [\#218](https://github.com/tjgionet/minimum-viable-factory/pull/218); live: reviewer [run 50682856251](https://github.com/tjgionet/minimum-viable-factory/actions/runs/50682856251) and reviser [run 50682978906](https://github.com/tjgionet/minimum-viable-factory/actions/runs/50682978906) recorded their agent versions in tictactoe's records) |
| J-108 | A product job is proven by its tests and its type check | J-202 | ADR-0027, ADR-0024 | proven ([CI run](https://github.com/tjgionet/minimum-viable-factory/actions/runs/50671204049), [\#194](https://github.com/tjgionet/minimum-viable-factory/pull/194), [\#195](https://github.com/tjgionet/minimum-viable-factory/pull/195), [\#198](https://github.com/tjgionet/minimum-viable-factory/pull/198), [\#199](https://github.com/tjgionet/minimum-viable-factory/pull/199); tictactoe J-1 to J-6 backfilled, [run](https://github.com/tjgionet/minimum-viable-factory/actions/runs/50671034545)) |
| J-109 | A design reviewer reads a proven UI job's screenshots | J-108, J-103 | ADR-0026, ADR-0024, ADR-0025 | proven ([CI run](https://github.com/tjgionet/minimum-viable-factory/actions/runs/50671978261), [\#200](https://github.com/tjgionet/minimum-viable-factory/pull/200)–[\#208](https://github.com/tjgionet/minimum-viable-factory/pull/208); live: [run 50671994725](https://github.com/tjgionet/minimum-viable-factory/actions/runs/50671994725), 28 findings on tictactoe) |
| J-110 | Design findings are merged, by code then by a reporter | J-109 | ADR-0030, ADR-0026, ADR-0029 | proven ([CI run](https://github.com/tjgionet/minimum-viable-factory/actions/runs/50677000898), [\#212](https://github.com/tjgionet/minimum-viable-factory/pull/212), [\#213](https://github.com/tjgionet/minimum-viable-factory/pull/213), [\#214](https://github.com/tjgionet/minimum-viable-factory/pull/214); live: [run 50677676956](https://github.com/tjgionet/minimum-viable-factory/actions/runs/50677676956), 28 findings to 15) |
| J-111 | Every change to a product's main re-proves every job | J-108, J-202 | ADR-0032, ADR-0027 | proven ([CI run](https://github.com/tjgionet/minimum-viable-factory/actions/runs/50808594058), [\#239](https://github.com/tjgionet/minimum-viable-factory/pull/239)–[\#243](https://github.com/tjgionet/minimum-viable-factory/pull/243), tictactoe [\#68](https://github.com/tjgionet/tictactoe/pull/68), [\#69](https://github.com/tjgionet/tictactoe/pull/69); live: sweep [run 50810600901](https://github.com/tjgionet/minimum-viable-factory/actions/runs/50810600901) recorded 28 records for J-1 to J-13 at tictactoe main 73ce353, all still proven; a second sweep recorded nothing) |
| J-112 | Stale evidence and work built on unproven jobs are flagged | J-111, J-109 | ADR-0032, ADR-0026 | proven ([CI run](https://github.com/tjgionet/minimum-viable-factory/actions/runs/50831535699/job/156879758624), [\#245](https://github.com/tjgionet/minimum-viable-factory/pull/245)–[\#247](https://github.com/tjgionet/minimum-viable-factory/pull/247); live: on tictactoe's records, 7 of the 9 open design findings are stale, read from J-7 to J-10's build runs before J-12 and J-13 changed `src/`) |
| J-113 | The test writer and the implementer get a brief, an index and scoped retrieval | J-107 | ADR-0031, ADR-0029, ADR-0007 | open |
| J-114 | Deferrals are revisited by a check | J-201 | ADR-0033 | open |
| J-115 | A job refused three times is escalated, not retried | J-104, J-111 | ADR-0033 | open |
| J-106 | A first real outcome is proven end to end | every other job | all | open |

The table is in build order. The first block (J-303 to J-204) is what makes the factory safe to run at all: the stop-ship questions come first (PRD-001). J-306 creates the AWS access the agents need, so it comes before the first job that calls a model (J-301). The core loop comes next, then learning, dependencies, enterprise requirements, and measures. The console (J-701 to J-707) comes after the core, so it drives a factory that already works. J-106 is version 1's acceptance test, and the first outcome it proves is shaped, approved, and started from the console.

## Decisions

| ADR | Decision | Status |
|---|---|---|
| [ADR-0002](adr/ADR-0002-github-actions-owner-only.md) | GitHub Actions in this repository, started only by its owner | Accepted |
| [ADR-0004](adr/ADR-0004-agents-push-branches-gate-merges.md) | Agents push branches; only the gate merges to main | Accepted |
| [ADR-0005](adr/ADR-0005-locked-tests-and-required-checks.md) | Tests locked by path; required checks for version 1 | Accepted |
| [ADR-0007](adr/ADR-0007-untrusted-input-and-tool-allowlist.md) | Outside content is data; tool allowlist per role | Accepted |
| [ADR-0008](adr/ADR-0008-traces.md) | Every agent run leaves a trace written by code | Accepted |
| [ADR-0009](adr/ADR-0009-dependencies-verified.md) | Dependencies verified by code; TypeScript and npm first | Accepted |
| [ADR-0011](adr/ADR-0011-factory-in-typescript.md) | The factory is written in TypeScript | Accepted |
| [ADR-0012](adr/ADR-0012-bedrock-through-oidc.md) | Agents reach Claude through Bedrock with no stored secret | Accepted |
| [ADR-0021](adr/ADR-0021-one-front-door-for-the-product-owner-interface.md) | One front door serves the product owner interface; approvals go through a separate pull-request function | Accepted |
| [ADR-0014](adr/ADR-0014-changes-reach-main-through-the-gate.md) | Outcomes need the owner's approval; everything else reaches main through the gate | Accepted |
| [ADR-0015](adr/ADR-0015-auth-failures-explain-themselves.md) | Auth and provisioning failures logged with their reason, in CloudWatch, from the first deploy | Accepted |
| [ADR-0016](adr/ADR-0016-enterprise-requirements-v1-three.md) | Enterprise requirements attach to every job; three in v1, including source-and-identity access | Accepted |
| [ADR-0017](adr/ADR-0017-sonnet-4-6-until-5x-opens.md) | Agents use Claude Sonnet 4.6 until AWS opens the 5.x models | Accepted |
| [ADR-0022](adr/ADR-0022-each-product-has-its-own-repository.md) | Each product has its own repository, and its graph lives there | Accepted |
| [ADR-0023](adr/ADR-0023-the-gate-signs-in-to-aws-for-its-key-only.md) | The gate signs in to AWS for its key and nothing else; amends ADR-0012 | Accepted |
| [ADR-0024](adr/ADR-0024-products-with-a-ui-are-tested-in-a-browser.md) | Products with a user interface are tested in a real browser, with Playwright | Accepted |
| [ADR-0025](adr/ADR-0025-review-rounds-are-limited-then-the-owner-decides.md) | The reviewer reviews only untested jobs, for at most two rounds; then the owner decides | Accepted |
| [ADR-0026](adr/ADR-0026-a-design-reviewer-reads-the-screenshots.md) | A design reviewer reads a proven UI job's screenshots; its findings wait for the owner | Accepted |
| [ADR-0027](adr/ADR-0027-a-product-job-is-proven-by-its-tests-and-its-type-check.md) | A product job is proven by its tests and its type check | Accepted |
| [ADR-0028](adr/ADR-0028-a-locked-test-is-changed-only-in-a-tests-pull-request-the-owner-approves.md) | A locked test changes only in a tests pull request the owner approves | Accepted |
| [ADR-0029](adr/ADR-0029-agent-changes-are-versioned-and-lessons-must-be-general.md) | An agent's version is recorded on its work; prompt lessons must be general | Accepted |
| [ADR-0030](adr/ADR-0030-design-findings-are-merged-by-code-then-by-a-reporter.md) | Design findings are merged, by code then by a reporter; the owner still decides each | Accepted |

Edges: ADR-0014 limits `pusher` to opening pull requests.

## Version 1 is done when

1. J-106 is proven: one real outcome, built and proven end to end by the factory.
2. The owner has answered all eleven Quick Assessment questions safely, with evidence, in `assessment/quick-assessment-v1.md`.
3. PRD-007 is proven: the owner can shape, approve, start, watch, and receive that outcome from the console (ADR-0021).
