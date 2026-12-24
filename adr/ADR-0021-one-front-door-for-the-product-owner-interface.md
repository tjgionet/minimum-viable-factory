# ADR-0021: One front door serves the product owner interface; approvals go through a separate pull-request function

Status: Accepted by the owner, 2026-12-14.

Fixes: where the product owner interface is served

Kit lineage: [SPEC §9 (H3)](https://github.com/tjgionet/machines-that-learn/blob/main/kit/SPEC.md), [PRD-000](../prd/PRD-000-kit-lineage.md).

## Context

The owner needs a page where they shape an outcome in a live conversation with the product owner agent, and approve it. The kit requires that the coordinator is not reachable from the internet, and that access to any internet-facing interface requires authentication (H3). Putting the page on GitHub Pages with the functions behind a second address means two public surfaces and cross-origin rules to get right, for one user.

## Decision

1. **One public address.** A single AWS function, the front door, serves the console page and the chat. It is the only part of the factory the internet can reach.
2. **Only the owner gets in.** Every request is checked for a GitHub sign-in as the owner before anything else runs. Sessions are short-lived (PRD-007 J-701).
3. **The front door runs the model and holds no GitHub write credential.** The chat's model can draft proposals to the drafts store and nothing else. Its tools are an allowlist (ADR-0007), and outside content reaches it as marked data.
4. **Approvals go through a separate pull-request function.** The `pusher` function runs no model, has no public address, and is invoked only by the front door's approval handler, on an owner request that carries the hash of the content the owner approved. It refuses content whose hash differs, and any path the request may not change. It is the only part of the factory holding a credential that writes to GitHub.
5. **The model cannot call `pusher`.** It is not in the chat's tool list. Only the approval handler is.
6. **No GitHub Pages.** The page is served by the front door.
7. **Spend is capped** per day and by concurrency, and the AWS budget alert from ADR-0012 covers it.
8. **Infrastructure is protected.** `infra/` is a protected path (ADR-0005): no agent patch may change it, and only the owner deploys it.
9. **Traced.** Every model call is logged with the proposal it produced, the pinned model, and the result (ADR-0008).

## Alternatives

- **GitHub Pages plus a separate AWS address.** Two public surfaces, and a cross-origin rule to keep correct. Rejected for one user.
- **One function for everything, including approvals.** Gives the model-facing code a write path to GitHub, which ADR-0004 rules out. Rejected.
- **GitHub only, no backend.** Each message would start a workflow run, so replies would take about a minute. Rejected: the owner wants a live conversation.
- **A managed agent runtime on AWS.** Set aside for version 1 by the owner on 2026-12-12. The factory keeps memory, traces, and tool limits in its own code, so code decides.

## Consequences

- The page is served from a function rather than free static hosting. At one owner's usage the cost is negligible; model tokens are the main cost.
- The front door is the one internet-facing surface to secure: the sign-in, the page, and the chat.
- Whether one function URL needs a web firewall in front of it is not decided here. The owner starts without one.
- ADR-0014's approval rules are unchanged: the owner approves outcomes, and the gate merges everything else.

## Criteria

The rules of this decision that code checks, each with the tests that prove it (ADR-0045 point 6, J-143).

- ADR-0021-C1 The agent access stack exists; only agent jobs on main can use it [test: tests/J-306/agent-access.test.ts "the role trusts exactly the factory-agents subject, with no wildcard"]
- ADR-0021-C2 The console stack exists; each function holds only what it needs [test: tests/J-700/console-stack.test.ts "neither role has managed policies, a permissions boundary to widen, wildcard actions, or a wildcard resource"]
- ADR-0021-C3 Only the owner can sign in [test: tests/J-701/sign-in.test.ts "another GitHub user signing in gets no session"]
- ADR-0021-C4 The product owner conversation is live and can only draft [test: tests/J-702/chat.test.ts "the call goes to the pinned model, with exactly the draft tool and nothing else"]
- ADR-0021-C5 The page shows the factory's status from its records [test: tests/J-705/front-status.test.ts "the page without a session shows no status, and the records are not read"]
- ADR-0021-C6 The result is presented when an outcome is proven [test: tests/J-706/result.test.ts "an outcome with one job unproven shows that job and no result, though graph.md says it is proven"]
- ADR-0021-C7 Console spend is capped and every call is traced [test: tests/J-707/spend.test.ts "every model call leaves one complete log line: draft, model, prompt and reply hashes, tokens, cost"]
