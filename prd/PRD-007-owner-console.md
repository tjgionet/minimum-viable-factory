# PRD-007: The owner drives the factory from one page

Outcome: from one page, the owner shapes an outcome in a live conversation with the product owner agent, approves it, starts the factory through GitHub's own Run page, watches it work, and is shown what it delivered.
Personas: P1 Owner.
Kit: V6, H1, H3, E7, E12. Decisions: ADR-0012, ADR-0013, ADR-0014.

The console adds no new authority: everything it does, the owner could do in GitHub by hand. It is built after the factory's core, so it drives a factory that already works.

## Jobs

### J-701 Only the owner can sign in
- Sign-in goes through the GitHub App. A session is issued only when the GitHub user's numeric ID matches the configured owner ID. Sessions are short-lived.
- Every backend function refuses a request without a valid session.
- Test: a fixture sign-in as another GitHub user gets no session; each function refuses a request with no session, an expired one, or a forged one.

### J-702 The product owner conversation is live and can only draft
- Replies stream as they are written, through Bedrock, from the `chat` function.
- The agent can write only to the drafts table. Its IAM role allows Bedrock calls on the pinned model and draft reads and writes, nothing else.
- Each draft keeps the conversation that produced it.
- Test: the first streamed tokens of a fixture conversation arrive before the reply is complete; the `chat` role is refused when it tries to read the GitHub App's key or write to GitHub.

### J-703 Approval opens a pull request through deterministic code
- The page shows the exact outcome file as a diff. Approving sends the draft ID and the hash of what was shown to `pusher`.
- `pusher` applies ADR-0014's checks, then opens a pull request that touches only `outcomes/`.
- Test: a draft changed after approval is refused; a draft that writes outside `outcomes/`, misnames its file, or exceeds the size cap is refused; a valid one opens a pull request with exactly the approved content.

### J-704 Run links to GitHub's own Run page
- The page's Run button opens the factory workflow's Run page in GitHub, where the owner starts it. The console holds no credential that can start a run (ADR-0014).
- Test: the link points to this repository's factory workflow; no backend function holds a GitHub user token or any token with `actions` permission.

### J-705 The page shows the factory's status from its records
- The page shows the frontier, each job's proof state and evidence, open escalations, and cost so far, read from `factory-state` and the Actions API. Nothing on it is the agent's own account of progress.
- Test: for a fixture state branch, the page's job states match the proof query's results.

### J-706 The result is presented when an outcome is proven
- When every job in an outcome is proven, the page shows a summary of what was delivered and links to the merged changes and the release, and to a deployed preview when the outcome describes a web app.
- Test: a fixture outcome with all jobs proven shows its links; with one job unproven, it shows that job and no result.

### J-707 Console spend is capped and every call is traced
- `chat` enforces a per-day cap on calls and tokens, and its concurrency is limited. The AWS Budgets alert covers Bedrock spend for both the console and the factory.
- Every `chat` call is logged with draft, model, prompt and reply hashes, tokens, and cost; every `pusher` action with its draft and result.
- Test: a fixture day over the cap is refused with a clear message; every call in a fixture conversation has a complete log record.
