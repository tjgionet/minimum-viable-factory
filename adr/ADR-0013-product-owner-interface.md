# ADR-0013: The product owner interface is the only part of the factory the internet can reach

Status: Accepted by the owner, 2026-12-14. Replaces the owner console design accepted 2026-12-12.

## Context

The owner needs a way to say what outcome they want, and to check that what the factory builds matches their expectations. That conversation is with a product owner agent: it helps shape the PRD, asks about the customer's requirements, and proposes what the factory will build.

The kit requires that the coordinator's interface is not reachable from the public internet, and that access requires authentication (H3). The coordinator, workers, and gate stay off the internet entirely. The product owner conversation is a separate, owner-facing interface, and it is the only part of the factory that is reachable from the internet.

GitHub Pages serves static files only, so the conversation needs a small serverless backend to hold a credential and call a model.

## Decision

1. **The interface.** A static page on GitHub Pages, with a chat to the product owner agent, is the only part of the factory the internet can reach. The page calls a small set of serverless functions on AWS, defined as infrastructure code in `infra/` (plain TypeScript).
2. **Authenticated access.** Every request to the interface must be authenticated through GitHub sign-in as the owner. This is the reading of H3 this record adopts: authenticated access to this interface is allowed; the coordinator is not reachable at all.
3. **Proposals only.** The product owner agent drafts PRDs, personas, and acceptance criteria. It writes proposals to a drafts store, and nothing else. It holds no credential that can write to the repository, and it cannot dispatch intents, approve tests, merge, or change any gate.
4. **Submitted proposals enter the graph through the gate.** When the owner asks the chat to submit a proposal, deterministic code (the `pusher` function) opens a branch and a pull request from it. The gate decides, and a proposal that passes merges without a further approval (ADR-0004, ADR-0014). The chat never writes to the repository itself.
5. **Read-only status.** The interface shows the factory's status and results from the same records anyone reads, through GitHub's API. It holds no credential that can start a run.
6. **Spend is capped** per day and by concurrency, and the AWS budget alert from ADR-0012 covers it.
7. **Infrastructure is protected.** `infra/` is a protected path (ADR-0005): no agent patch may change it, and only the owner deploys it.
8. **Traced.** Every model call is logged with the proposal it produced, the pinned model, and the result (ADR-0008).

## Alternatives

- **GitHub only, no backend.** Each message would start a workflow run, so replies would take about a minute. Rejected: the owner wants a live conversation.
- **One function doing everything.** Simpler, but it would hold both a model and write access, which ADR-0004 rules out.
- **A managed agent runtime on AWS** (Bedrock AgentCore or the Strands framework). Set aside for version 1 by the owner on 2026-12-12. The factory keeps memory, traces, and tool limits in its own code so that code decides, and a managed runtime would move those where they cannot be read or tested here.

## Consequences

- One internet-facing surface to secure: the sign-in, the chat function, and the proposals store.
- At one owner's usage the serverless parts should cost very little; model tokens are the main cost.
