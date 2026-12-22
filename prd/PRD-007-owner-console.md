# PRD-007: The owner drives the factory from one page

Outcome: from one page, the owner shapes an outcome in a live conversation with the product owner agent, approves it, starts the factory through GitHub's own Run page, watches it work, and is shown what it delivered.
Personas: P1 Owner.
Kit: V6, H1, H3, E7, E12. Decisions: ADR-0012, ADR-0014, ADR-0021.

The console adds no new authority: everything it does, the owner could do in GitHub by hand. It is built after the factory's core, so it drives a factory that already works.

## Jobs

### J-700 The console stack exists, with each function holding only what it needs
- A second stack in `infra/`, `FactoryConsole`, creates what ADR-0021 decides: the `front` function, which serves the page, sign-in and chat behind one function URL; the `pusher` function, which has no URL; the drafts table; and three secrets in AWS Secrets Manager, with one IAM role per function. The three secrets are the GitHub App's private key (read only by `pusher`), its client secret (read by `front` to complete sign-in), and the session signing key. The stack generates the signing key's value itself, so no person ever sees it; the owner puts in the other two (SETUP.md, part D).
- Each function's role allows only what ADR-0021 gives it: only `front` can call Bedrock, on the pinned model only; only `pusher` can read the GitHub App's private key and write to GitHub; `front` can invoke `pusher` only from the approval handler.
- The `front` function URL allows browser requests only from its own address. `pusher` has no function URL. `front` has reserved concurrency set.
- Each function's log group is created in the same stack, with retention, and its role can write only to that log group (ADR-0015).
- Deployed by the owner, like J-306. The GitHub App is created by `setup:github-app`, which writes its private key and client secret straight into Secrets Manager .
- Tests, against the generated template: each role's permissions match its row and nothing more; `front` cannot read the GitHub App's private key or write to GitHub; `pusher` cannot call Bedrock and has no function URL; the allowed origin is exactly the `front` address; every function has its own log group and write permission to it.
- After the owner deploys it, the verify script passes. Each function refuses a request with no session, and logs one line with reason code `no_session`.

### J-701 Only the owner can sign in
- Sign-in goes through the GitHub App. A session is issued only when the GitHub user's numeric ID matches the configured owner ID. Sessions are short-lived.
- Every backend function refuses a request without a valid session.
- Test: a fixture sign-in as another GitHub user gets no session; each function refuses a request with no session, an expired one, or a forged one, and logs the matching reason code (ADR-0015) with no token or session value in the line.

### J-702 The product owner conversation is live and can only draft
- Replies stream as they are written, through Bedrock, from the `front` function.
- The agent can write only to the drafts table. Its IAM role allows Bedrock calls on the pinned model and draft reads and writes, nothing else.
- Each draft keeps the conversation that produced it.
- Test: the first streamed tokens of a fixture conversation arrive before the reply is complete; the `front` role is refused when it tries to read the GitHub App's private key or write to GitHub.

### J-703 Approval of an outcome opens a pull request through deterministic code; the gate merges it
- The page shows the exact outcome file as a diff. Approving sends the draft ID and the hash of what was shown, through `front`, to `pusher`. PRD proposals are submitted without approval and do not use this step.
- `pusher` applies its checks (in code, per ADR-0014), then opens a pull request that touches only `outcomes/` or `prd/`. The gate merges it when it passes.
- Test: an outcome changed after approval is refused; a draft that writes outside those paths, misnames its file, or exceeds the size cap is refused; a valid one opens a pull request with exactly the approved content, and the gate merges it without a person.

### J-704 Run links to GitHub's own Run page
- The page's Run button opens the factory workflow's Run page in GitHub, where the owner starts it. The console holds no credential that can start a run (ADR-0014).
- Test: the link points to this repository's factory workflow; no backend function holds a GitHub user token or any token with `actions` permission.

### J-705 The page shows the factory's status from its records
- The page shows the frontier, each job's proof state and evidence, open escalations, and cost so far, read from the product repository's state and the Actions API (ADR-0022). Nothing on it is the agent's own account of progress.
- Test: for a fixture state branch, the page's job states match the proof query's results.

### J-706 The result is presented when an outcome is proven
- When every job in an outcome is proven, the page shows a summary of what was delivered and links to the merged changes and the release, and to a deployed preview when the outcome describes a web app.
- Test: a fixture outcome with all jobs proven shows its links; with one job unproven, it shows that job and no result.

### J-707 Console spend is capped and every call is traced
- `front` enforces a per-day cap on calls and tokens, and its concurrency is limited. The AWS Budgets alert covers Bedrock spend for both the console and the factory.
- Every chat call is logged with draft, model, prompt and reply hashes, tokens, and cost; every `pusher` action with its draft and result.
- Test: a fixture day over the cap is refused with a clear message; every call in a fixture conversation has a complete log record.

### J-708 The console chat uses a 1-hour prompt cache, and its meter prices cached tokens (ADR-0034)
- Every ConverseStream request from the chat carries a `cachePoint` with a 1-hour TTL after the last block of the last user message and after the last block of the user message before it, if any.
- `spend.ts` prices input, cache writes (at the 1-hour write price), cache reads and output; the day's token count adds all four. Each call's log line records the cached tokens.
- The Lambda function, its role and its stack do not change.
- Test: a fixture conversation's requests carry the cache points in those places; a stream whose usage reports cache reads and writes is priced and counted exactly.
