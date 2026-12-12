# ADR-0013: The owner drives the factory from a console on GitHub Pages with a serverless AWS backend

Status: Proposed. Direction chosen by the owner on 2026-12-12 (a page to refine outcomes with the product owner, watch the factory, and see results; a snappy conversation; serverless on AWS; Bedrock); the details below are proposed.

## Context

The owner wants one page where they can work with the product owner agent to shape an outcome, approve it, start the factory, watch it, and be shown the result. They want the conversation to feel live. GitHub Pages serves static files only, so it cannot hold a credential or run a model; a live conversation needs a backend.

This adds the console (PRD-007) to version 1. ADR-0001's bar is unchanged: the factory still has to answer all eleven Quick Assessment questions safely. Version 1 is now done when that holds, J-106 is proven, and PRD-007 is proven.

## Decision

1. **The page** is a static TypeScript app on GitHub Pages, built and published from this repository, and it is the console's whole interface: the conversation, approvals, Run, status, and results all happen there. It holds no secret, so it is fine that anyone can load it.
2. **The backend** is AWS Lambda behind function URLs with response streaming, defined as infrastructure code in `infra/` (AWS CDK, TypeScript) and deployed by the owner. Three functions, each holding only what it needs:

    | Function | Can | Cannot |
    |---|---|---|
    | `session` | Sign the owner in with GitHub, issue a short-lived session | Call a model, write to GitHub |
    | `chat` | Stream the product owner agent's replies through Bedrock; save drafts | Write to GitHub; read the GitHub App's keys |
    | `pusher` | Open a pull request for an approved draft; start a factory run as the owner (ADR-0014) | Call a model |

    This is ADR-0004's rule applied to the console: the function that runs a model holds nothing that can write, and the function that writes runs no model.

3. **Only the owner gets in.** Each function accepts browser requests only from the console's Pages address (CORS), which stops other sites using the owner's browser to call it. That is not the security boundary, since anything outside a browser can send any origin; the session check is. Sign-in is through a GitHub App installed on this repository only. Every function refuses any request without a valid session, and `session` issues one only when the GitHub user's numeric ID matches the owner's, stored in configuration, not their username, which can change.
4. **Not a control plane.** The backend is reachable from the internet, so the kit's rule that the coordinator is not (H3) is kept by giving it no control: it cannot dispatch intents, approve tests, merge, or change any graph. The most it can do is what the owner could do in GitHub themselves: open a pull request into `outcomes/` and press Run, each only after the owner's approval on the page.
5. **Drafts** are stored in a DynamoDB table, readable by `chat` and `pusher`, keyed by draft, with the full conversation that produced each one.
6. **Status and results come from the factory's own records.** The page reads the public `factory-state` branch and the Actions run status through GitHub's API: the frontier, each job's proof state, evidence, escalations, and cost so far. When an outcome is proven, the page shows what was delivered and links to it: the merged changes, the release, and, if the outcome describes a web app, its deployed preview.
7. **Spend is capped.** `chat` has a per-day cap on Bedrock calls and tokens, and reserved concurrency limits how many requests can run at once. The AWS Budgets alert from ADR-0012 covers it too.
8. **Infrastructure is protected.** `infra/` is added to the protected paths in ADR-0005: no agent patch may change it, and it is deployed only by the owner. Changing it is a person's change, reviewed in a pull request.
9. **Traced.** Every `chat` model call is logged with the draft, the pinned model, hashes of the prompt and reply, tokens, and cost (E12). Every `pusher` action is logged with the draft it acted on and the result.

## Alternatives

- **GitHub only, no backend.** Each message starts a workflow run, so replies take about a minute. Rejected: the owner wants a live conversation.
- **One function doing everything.** Simpler, but one function would hold both a model and write access, which ADR-0004 rules out.
- **Amazon Bedrock AgentCore or the Strands Agents framework** to run the product owner agent. Considered by the owner on 2026-12-12 and set aside for version 1. The console's agent is one model in conversation with the owner, which a streaming Lambda function handles. The factory already keeps memory, traces, and tool limits in its own code, on purpose, so that code decides (V6); a managed runtime would duplicate those and put the most security-critical parts where they cannot be read or tested here. Worth revisiting if agents should run long tasks in AWS rather than in GitHub Actions.

## Consequences

- One more system to secure and deploy: an AWS account with three functions, one table, one IAM role per function, and a GitHub App.
- At one owner's usage, Lambda, DynamoDB, and function URLs should cost very little; Bedrock tokens are the main cost.
