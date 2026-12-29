# ADR-0049: The owner starts projects and answers the factory's questions in the console

Status: Accepted by the owner, 2026-12-26; answers together (point 5), 2026-12-28; new rules that replace old ones, and whose question each is (points 1, 5 and 8), 2026-12-29.

Fixes: how a project starts, where the factory's questions reach the owner, and how an answer takes effect

Kit lineage: [SPEC section 8 (E13)](https://github.com/tjgionet/machines-that-learn/blob/main/kit/SPEC.md), [ADR-0014](ADR-0014-changes-reach-main-through-the-gate.md), [ADR-0021](ADR-0021-one-front-door-for-the-product-owner-interface.md).

## Context

The owner (2026-12-26) wants the console as "my mailbox for when human questions arise", first of all mandate conflicts and budget approvals, and to create a project there by setting its monthly budget and its repository. Today a mandate conflict only turns a project's `proof` red, a waiver is a file edited by hand, and other questions arrive in chat. The kit asks that people get the decisions only they can make, each with its evidence (E13).

## Decision

1. **One list, for every project.** Everything that waits for the owner is in it: a mandate a project does not meet, a month's budget that is reached, a job that waits for the owner, and a new rule of a project that would take the place of an old one ([ADR-0042](ADR-0042-criteria-are-graph-nodes-with-subjects-and-a-new-outcome-names-what-it-replaces.md)). Code computes the list from the records and the repositories. No model adds, removes or ranks an entry.
2. **Each entry can be decided where it stands.** It shows the project, the evidence, what is blocked, and the answers allowed.
3. **An answer is the owner's act.** It takes effect only from a signed-in owner's request that names the entry and the exact change shown. If the entry has changed since, the answer is refused.
4. **An answer goes the way an approved outcome does.** The function that runs no model opens the pull request, and the gate merges it (ADR-0014, ADR-0021). The chat's model cannot answer an entry.
5. **An answer changes one thing.** It waives one mandate for one project until a date (ADR-0016), sets one project's monthly budget or adds to it for one month (ADR-0051), sends one job back, or says yes to one new rule taking the place of the old ones it names. The answers to the findings of one project's jobs may be confirmed together, as one change: each names its own finding, and one whose finding has changed is left out while the others stand. Changing an outcome goes through the chat and its own approval.
6. **A project starts with a repository and a monthly budget.** The budget is an answer like any other. The console holds no credential that creates a repository or changes its settings: it opens GitHub's own pages for that, as it does to start a run (ADR-0014), and shows which steps are done from what it can read. No paid run starts before they all are.
7. **The owner is told once** when an entry appears, by email, with a link to the console and nothing secret.
8. **Each question is shown to the persona it is for.** What a product does is the outcome owner's to say, so a new rule that would replace an old one is asked there. Money, automatic runs and the mandates every project keeps are the factory manager's.

## Alternatives

- **GitHub issues.** The factory never reads instructions from issues (J-101), so an answer there could not take effect.
- **Let the console create and protect repositories.** The one part of the factory the internet can reach would hold a credential over the owner's whole account. Rejected.
- **Answers by email.** An email does not prove who sent it. Rejected.

## Consequences

- The console's address can now change waivers and budgets through a pull request, where before it could only add outcomes. Points 3 to 6 limit that.
- The console's two views, for the outcome owner and the factory manager, are one person's two jobs: a view hides things and grants nothing. A second person would need a new decision, since only the owner can sign in (ADR-0021).
- Starting a run stays on GitHub's own page (ADR-0014 point 4).

## Criteria

The rules of this decision that code checks, each with the tests that prove it (ADR-0045 point 6, J-143).

- ADR-0049-C1 What waits for the owner is in one list, each entry with its evidence [test: tests/J-179/mailbox.test.ts "an unmet mandate, a reached budget and a job waiting for the owner are each listed with their evidence"]
- ADR-0049-C2 Only the owner's own answer, to the entry as it stands, takes effect [test: tests/J-179/mailbox.test.ts "an answer to an entry that has changed, or without the owner's session, is refused"]
- ADR-0049-C3 An answer changes one thing [test: tests/J-179/mailbox.test.ts "the gate merges a pull request that holds exactly one answer, and leaves any other"]
- ADR-0049-C5 Answers confirmed together are one change, and one whose finding has changed is left out while the others stand [test: tests/J-196/together.test.ts "an answer to a finding that has changed is left out, and the others stand"]
- ADR-0049-C6 A new rule takes the place of an old one only with the owner's yes to both as they read [test: tests/J-232/approve-new-rule.test.ts "the gate records the yes only while both rules read as they did"]
- ADR-0049-C4 The owner is told once of each new entry [test: tests/J-179/mailbox.test.ts "one email is sent per new entry, with a link to the console and nothing of the evidence"]

## Concepts

Guidance until its rules are written as criteria with tests (ADR-0045 point 6, J-143).

- ADR-0049-K2 The console can start a project without holding a credential over the owner's repositories
