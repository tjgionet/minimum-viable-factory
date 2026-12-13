# ADR-0013: The owner drives the factory from a console on GitHub Pages with a serverless AWS backend

Status: Accepted by the owner, 2026-12-12.

## Context

The owner wants one page where they can work with the product owner agent to shape an outcome, approve it, start the factory, watch it, and see the result, with the conversation feeling live. GitHub Pages serves static files only, so it cannot hold a credential or run a model; a live conversation needs a backend.

This adds the console (PRD-007) to version 1. ADR-0001's bar is unchanged: the factory still has to answer all eleven Quick Assessment questions safely. Version 1 is done when that holds, J-106 is proven, and PRD-007 is proven.

## Decision

1. **The page** is a static app on GitHub Pages, built and published from this repository. It is the console's whole interface. It holds no secret, so it is fine that anyone can load it.
2. **The backend** is serverless functions on AWS behind streaming function URLs, defined as infrastructure code in `infra/` (plain TypeScript, ADR-0019). Each function holds only what it needs:

    | Function | Can | Cannot |
    |---|---|---|
    | `session` | Sign the owner in with GitHub and issue a short-lived session | Call a model, write to GitHub |
    | `chat` | Stream the product owner agent's replies through Bedrock; save drafts | Write to GitHub; read the GitHub App's keys |
    | `pusher` | Open a pull request for an approved draft | Call a model |

    This is ADR-0004's rule applied to the console: the function that runs a model holds nothing that can write, and the function that writes runs no model.
3. **Only the owner gets in.** Sign-in is through a GitHub App installed on this repository only. Every function refuses requests without a valid session, and a session is issued only to the owner's numeric GitHub ID, not their username, which can change. Browser origin restrictions reduce cross-site misuse but are not the security boundary; the session check is.
4. **Not a control plane.** The backend is reachable from the internet, so it is given no control over the factory. It cannot dispatch intents, approve tests, merge, or change any graph. At most it opens a pull request into `outcomes/`, after the owner approves on the page (ADR-0014).
5. **Drafts** are stored in a database readable by `chat` and `pusher`, with the conversation that produced each one.
6. **Status and results come from the factory's own records**, read through GitHub's API, so the page shows what the factory actually did.
7. **Spend is capped** per day and by concurrency, and the AWS budget alert from ADR-0012 covers it.
8. **Infrastructure is protected.** `infra/` is a protected path (ADR-0005): no agent patch may change it, and only the owner deploys it.
9. **Traced.** Every model call and every `pusher` action is logged with the draft it acted on, the pinned model, and the result (E12).

## Alternatives

- **GitHub only, no backend.** Each message would start a workflow run, so replies would take about a minute. Rejected: the owner wants a live conversation.
- **One function doing everything.** Simpler, but it would hold both a model and write access, which ADR-0004 rules out.
- **A managed agent runtime on AWS** (Bedrock AgentCore or the Strands framework). Set aside for version 1 by the owner on 2026-12-12. The factory keeps memory, traces, and tool limits in its own code so that code decides (V6), and a managed runtime would move the most security-critical parts where they cannot be read or tested here. Worth revisiting if agents should run long tasks in AWS rather than in GitHub Actions.

## Consequences

- One more system to secure and deploy: an AWS account with three functions, a table, one role per function, and a GitHub App.
- At one owner's usage the serverless parts should cost very little; model tokens are the main cost.
