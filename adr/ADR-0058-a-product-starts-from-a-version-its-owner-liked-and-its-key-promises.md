# ADR-0058: A product starts from a version its owner liked, and from its key promises

Status: Accepted by the owner when they merge it.

Fixes: what must be known about an outcome before the factory plans it

Kit lineage: [SPEC sections 2 and 6 (mandates; tests written first)](https://github.com/tjgionet/machines-that-learn/blob/main/kit/SPEC.md); [ADR-0005](ADR-0005-locked-tests-and-required-checks.md), [ADR-0022](ADR-0022-each-product-has-its-own-repository.md), [ADR-0039](ADR-0039-a-jobs-new-tests-must-fail-before-its-code.md), [ADR-0042](ADR-0042-criteria-are-graph-nodes-with-subjects-and-a-new-outcome-names-what-it-replaces.md), [ADR-0045](ADR-0045-sources-are-manifested-by-criteria-and-the-criterion-is-what-is-proven.md), [ADR-0053](ADR-0053-an-approved-outcome-starts-its-own-runs.md).

## Context

Approving an outcome starts paid work (ADR-0053), and every sentence of it becomes locked rules. So a guess about how something should feel is locked before anyone has felt it, and each change of mind is a conflict to settle.

Pong was built both ways on 2026-12-29:

| | From sentences | From a version the owner liked |
|---|---|---|
| Locked rules | about 140 | 11 |
| Code, and tests | 1,274 and 5,427 lines | 208 and 166 lines |
| Spent from Pong's budget | about $34, not finished | none |
| The owner | "we've totally complicated this" | "I really like the new pong no negative feedback at all" |

The comparison is not even: the second had the first's lessons, and was made in a conversation the budget does not count. But what the owner wanted became clear by playing, not by reading.

Mapping Pong's rules by hand before its fourth version found what no review had: a game that nobody plays was won, and a rule about time made some balls 3 times as fast. So the map is kept, for the promises.

## Decision

1. **A new product starts with something to use.** The owner says who it is for, how it should feel, and what must never happen. Before anything is planned they get a working version, with a switch for each choice that is open, and it is changed until they say it is right.
2. **The version the owner liked is the product's first version.** It is not built again. It must first pass the type check, a review, and every requirement and decision that binds products.
3. **The key promises are found before any test is written.** This is part of discovery, and its result is the outcome the owner approves. With the owner, from what they said while using the version, each promise is:
   - **identified:** it is something the owner would be upset to lose;
   - **clarified:** it has one meaning, in the owner's words, and code or a person can tell whether it holds;
   - **simplified:** promises that say the same are one, and one that only says how the product works is dropped.

   The initiative decides how many there are; no number is a rule. Everything else may change whenever the product gets better by it, and what matters about it without being a promise is a concept.
4. **The first version's tests come after its code, this once.** Each promise has one test, and code shows that each test fails on a copy of the product that breaks its promise. Every job after that is built tests first.
5. **The promises are mapped and settled before they are approved.** The map names what they control, where they meet, and their extremes in numbers. Nothing is planned while an entry is open, and a conflict found later goes back to the map before a rule changes.
6. **A change is tried before it is a rule.** When it can only be judged by use, the owner tries it on a copy of the product first. One that breaks no promise needs no new outcome.
7. **Where a mistake is costly, the version tried is not kept.** That is a product that handles money, personal data or safety, or does what cannot be undone. It still starts with something to try, and is then built tests first, with as many rules as the risk needs. The owner says which kind it is before the first version is made.

## Where this departs from the kit

Kit 0.21.1 has tests written before any code, and every part of a mandate that code can check written as a criterion. Points 3 and 4 depart from both. The change is proposed to the kit.

## Alternatives

- **Keep throwing the trial away.** The owner then pays to have what they liked built again, and gets something else.
- **Fewer instructions from the owner.** What they said was not the fault. Locking it before they could try it was.
- **No tests until the product is liked by many.** The factory's agents could then break what the owner liked, and nothing would say so.

## Consequences

- What is not a promise can change without a test failing. The owner may notice it only in use, and may then make it a promise.
- A first version made quickly may hide weak code. Points 2 and 7 are for that.
- Outcomes and products from before this decision stay as they are.
- One product has shown this. The second one tells whether it holds.

## Concepts

Guidance until its rules are written as criteria with tests (ADR-0045 point 6, J-143).

- ADR-0058-K1 The owner uses a working version before any rule of a new product is locked
- ADR-0058-K2 Each promise is identified, clarified and simplified with the owner before a test is written for it
- ADR-0058-K3 No outcome is planned while its map is missing or has an open entry
- ADR-0058-K4 The owner sees the side effects of a choice when they make it
