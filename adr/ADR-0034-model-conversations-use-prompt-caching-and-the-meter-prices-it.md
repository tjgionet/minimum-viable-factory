# ADR-0034: Model conversations use prompt caching, and the meter prices cached tokens

Status: Accepted by the owner, 2026-12-21. The owner directed it the same day: "turn on prompt caching first. This is critical for streaming conversations on bedrock."

Fixes: how model conversations are cached and priced

Kit lineage: [SPEC section 8 (budgets: token and cost caps) and E7](https://github.com/tjgionet/machines-that-learn/blob/main/kit/SPEC.md), [SPEC section 5 (E11: context costs tokens)](https://github.com/tjgionet/machines-that-learn/blob/main/kit/SPEC.md), [WO5 (affordable results: cost per proven job)](https://github.com/tjgionet/machines-that-learn/blob/main/kit/SPEC.md), [ADR-0031](ADR-0031-builders-get-a-brief-an-index-and-scoped-retrieval.md), [ADR-0012](ADR-0012-bedrock-through-oidc.md), [ADR-0029](ADR-0029-agent-changes-are-versioned-and-lessons-must-be-general.md).

## Context

ADR-0031 made the test writer and the implementer converse: up to six turns, each of which sends Bedrock the whole conversation again (the brief, every file read so far, every call and result). The first build that used it, J-18 in Tic Tac Toe, cost US$1.03 (tests: 3 calls, 73,908 tokens, $0.33; implementation: 6 calls, 200,787 tokens, $0.70). J-10 to J-13 each cost about $0.39 in one call per stage. Almost all of the difference is the same prefix billed again on every turn.

The console's product-owner chat (J-702) has the same shape over a longer time: every owner message, and every tool round inside one, sends the whole conversation through ConverseStream again.

Bedrock caches a prompt prefix when the request marks it with a `cachePoint` block ([Bedrock prompt caching](https://docs.aws.amazon.com/bedrock/latest/userguide/prompt-caching.html)). For Claude Sonnet 4.6 on Bedrock:

- cache points may go in `tools`, `system` and `messages`, at most four per request; the prefix before a point must be at least 1,024 tokens, or the point is silently ignored;
- the cache lives 5 minutes by default, or 1 hour with `"ttl": "1h"`; a read refreshes it;
- a cache write costs 1.25 times the input price (2 times for 1 hour), and a read 0.1 times ([Anthropic pricing](https://platform.claude.com/docs/en/about-claude/pricing); Bedrock's own price list is the bill);
- a hit needs the prefix byte for byte; changing `toolChoice` invalidates the messages part of the cache, but not the tools part;
- **with caching on, `usage.inputTokens` counts only the tokens neither read from nor written to the cache.** Cached tokens are reported in `cacheReadInputTokens` and `cacheWriteInputTokens`.

The last point is the risk. Today both meters (`src/run/bedrock-cli.ts` for the factory, `src/console/spend.ts` for the console) price `inputTokens` and `outputTokens` only. Turning caching on without changing them would under-report cost and tokens, and the run's caps (E7) would stop meaning what they say.

## Decision

1. **The meter prices every token Bedrock reports.** A call's cost is input × input price + cache writes × write price + cache reads × read price + output × output price. The price table gains a write and a read price per model: for `us.anthropic.claude-sonnet-4-6`, US$4.125 and US$0.33 per million tokens (1.25 and 0.1 times its US$3.30 input price, which already includes the `us.` profile's 10 percent). A call's tokens, for the caps, are all four counts added together. A missing cache count is zero; one that is present but not a number is an error, like a missing usage today.
2. **A conversation marks its cache points; a single call does not.** In a request that is one turn of a conversation (ADR-0031: a request with `tools`), a cache point follows the last block of the last user message (to write the conversation so far) and the last block of the user message before it, if any (to read what the previous turn wrote). That is at most two of Bedrock's four. One-call roles (the product owner, the reviser, the reviewer, the design reviewer and reporter, and the forced-tool path) send no cache point, because a write that is never read costs 25 percent more.
3. **The builders' cache lives 5 minutes.** Their turns are seconds apart. The last turn, which forces `write_files`, carries no cache point: nothing follows it, and its changed `toolChoice` misses the messages cache anyway.
4. **The console chat's cache lives 1 hour.** The owner types on a phone, often more than 5 minutes apart. With a 1-hour cache, each new message is written once at 2 times and the rest of the conversation is read at 0.1 times. That saves money from the third request within an hour onward. The same two-point rule applies across owner messages and the tool rounds within one.
5. **The stage's log line shows the cached tokens.** "Proposed ... (N calls, T tokens, R read from cache, $C)" makes a hit visible in the run log without opening AWS.
6. **Nothing else changes.** No prompt, tool or schema changes, so the agents' versions (ADR-0029) stay the same. No IAM action is added; caching is part of the same Converse and ConverseStream calls (`bedrock:InvokeModel` and `bedrock:InvokeModelWithResponseStream`). The console's Lambda function, its role and its stack do not change; only its bundled code does, and it ships by the usual deploy, which the owner starts.

## Alternatives

- **Fewer turns or a smaller read allowance.** Cheaper, but it gives the builder less of the context the kit's progressive disclosure means it to have (E11). Caching keeps the context and drops most of its repeat cost.
- **Bedrock's automatic caching (a top-level `cache_control`).** Bedrock's runtime refuses it with a 400 error; explicit cache points are the only way there.
- **A 1-hour cache for the builders too.** It writes at 2 times, for turns that are seconds apart.
- **Keep `toolChoice` "any" on the last turn, so it also hits the cache.** That would change J-113's locked rule that the last turn forces `write_files` (ADR-0041), for one turn's saving. Revisit once J-116's runs show how often the last turn is reached.

## Consequences

- J-116 (PRD-001): the factory's Converse calls mark cache points in conversations, and its meter prices cached tokens.
- J-708 (PRD-007): the console chat does the same over ConverseStream, with a 1-hour cache, and `spend.ts` prices cached tokens. It reaches the owner on the next console deploy.
- Expected effect: on J-18's implementation, later turns read the brief and earlier reads at 0.1 times instead of 1 times; the estimate is about half of its $0.70. The first v3 builds after J-116 are the measurement, compared with J-18 and with J-10 to J-13.
- If Bedrock stops honouring a cache point, nothing breaks: the call is billed as today, and the log line shows zero read from cache.

## Criteria

The rules of this decision that code checks, each with the tests that prove it (ADR-0045 point 6, J-143).

- ADR-0034-C1 The console chat uses a 1-hour prompt cache, and its meter prices cached tokens [test: tests/J-708/chat-cache.test.ts "the meter counts and prices cached tokens, and logs them"]
- ADR-0034-C2 Model conversations use prompt caching, and the meter prices cached tokens [test: tests/J-116/cache-pricing.test.ts "a reply with cached tokens counts all of them and costs what the price table says"]
