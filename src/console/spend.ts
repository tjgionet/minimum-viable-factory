// J-707: the console's spend is capped per day, and every model call leaves one log line (PRD-007, ADR-0012,
// ADR-0021 points 7 and 9, ADR-0008). Tests: tests/J-707/spend.test.ts.
import { createHash } from "node:crypto";
import type { Model, ModelInput, StreamEvent } from "./chat.ts";

/** front's caps per UTC day. At the pinned model's output price, a full day costs under US$7. */
export const DAILY_CAPS: Readonly<{ calls: number; tokens: number }> = Object.freeze({ calls: 60, tokens: 400_000 });

/**
 * USD per million tokens, by model ID. Claude Sonnet 4.6 is US$3 input and US$15 output (Anthropic's pricing page,
 * 2026-12-19). The `us.` profile is a multi-region endpoint, which costs 10 percent more on Bedrock.
 * Amazon Bedrock's own price list is the bill: https://aws.amazon.com/bedrock/pricing/
 */
export interface Price { input: number; output: number; cacheWrite: number; cacheRead: number }

/** Tokens a call read from and wrote to Bedrock's prompt cache (ADR-0034); ttl "1h" when its cache points asked for 1 hour. */
export interface CacheTokens { readTokens: number; writeTokens: number; ttl?: "1h" }

/** A 1-hour cache write is 2 times the input price (Anthropic's pricing page, 2026-12-21; ADR-0034 point 4). */
const CACHE_WRITE_1H_TIMES_INPUT = 2;
export const PRICES_PER_MTOK: Readonly<Record<string, Price>> = Object.freeze({
  // A cache write is 1.25 times the input price and a cache read 0.1 times (Anthropic's pricing page, 2026-12-21;
  // ADR-0034). With caching on, Bedrock's inputTokens counts only tokens neither read from nor written to the cache.
  "us.anthropic.claude-sonnet-4-6": { input: 3.3, output: 16.5, cacheWrite: 4.125, cacheRead: 0.33 },
  // US$2 input and US$10 output; a cache read is 0.05 times the input price (Anthropic's pricing page, 2026-12-29).
  "us.anthropic.claude-sonnet-5-6": { input: 2.2, output: 11, cacheWrite: 2.75, cacheRead: 0.11 },
});

/** The name of the error a call over the day's cap throws. */
export const SPEND_CAP_REACHED = "SpendCapReached";

export interface Meter {
  /** Whether a call could be made today, without reserving it. */
  canSpend(day: string): Promise<boolean>;
  /** Reserves one call; false when the day's calls or tokens are at their cap. */
  reserve(day: string): Promise<boolean>;
  /** Adds a call's tokens to the day. */
  record(day: string, tokens: number): Promise<void>;
}

type Log = (line: string) => void;

const modelKey = (modelId: string) => modelId.slice(modelId.lastIndexOf("/") + 1);

export function costUsd(modelId: string, inputTokens: number, outputTokens: number, cache?: CacheTokens): number {
  const p = PRICES_PER_MTOK[modelKey(modelId)];
  if (p === undefined) throw new Error(`no price for model ${modelId}`);
  const writePrice = cache?.ttl === "1h" ? p.input * CACHE_WRITE_1H_TIMES_INPUT : p.cacheWrite;
  const cached = cache === undefined ? 0 : cache.writeTokens * writePrice + cache.readTokens * p.cacheRead;
  return (inputTokens * p.input + cached + outputTokens * p.output) / 1_000_000;
}

export const dayOf = (now: Date) => now.toISOString().slice(0, 10);

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

export function capReached(): Error {
  const e = new Error(`Today's chat limit is reached (${DAILY_CAPS.calls} calls or ${DAILY_CAPS.tokens.toLocaleString("en-US")} tokens). It resets at midnight UTC.`);
  e.name = SPEND_CAP_REACHED;
  return e;
}

/** The model, with each call reserved against the day's cap first and logged after. */
export function meteredModel(o: { model: Model; meter: Meter; draftId: string; now: () => Date; log: Log; /** Told what each call cost, or undefined when it reported no usage (J-181). */ called?: (usd: number | undefined) => void }): Model {
  return async function* (input: ModelInput): AsyncIterable<StreamEvent> {
    costUsd(input.modelId, 0, 0); // an unpriced model is refused before it is called
    const day = dayOf(o.now());
    if (!(await o.meter.reserve(day))) throw capReached();
    let reply = "";
    let inputTokens = 0;
    let outputTokens = 0;
    let cacheReadTokens = 0;
    let cacheWriteTokens = 0;
    let reported = false;
    let stopReason = "";
    let error: string | undefined;
    try {
      for await (const e of o.model(input)) {
        const delta = e.contentBlockDelta?.delta;
        if (typeof delta?.text === "string") reply += delta.text;
        if (typeof delta?.toolUse?.input === "string") reply += delta.toolUse.input;
        if (e.messageStop) stopReason = String(e.messageStop.stopReason ?? "");
        const usage = e.metadata?.usage;
        if (usage) {
          reported = true;
          inputTokens = Number(usage.inputTokens ?? 0);
          outputTokens = Number(usage.outputTokens ?? 0);
          // With caching on, inputTokens excludes the tokens read from or written to the cache (ADR-0034).
          cacheReadTokens = Number(usage.cacheReadInputTokens ?? 0);
          cacheWriteTokens = Number(usage.cacheWriteInputTokens ?? 0);
        }
        yield e;
      }
    } catch (e) {
      error = e instanceof Error ? e.name : "unknown";
      throw e;
    } finally {
      // The chat's cache points ask for 1 hour (chat.ts), so its writes are priced at the 1-hour price.
      const usd = costUsd(input.modelId, inputTokens, outputTokens, { readTokens: cacheReadTokens, writeTokens: cacheWriteTokens, ttl: "1h" });
      o.called?.(reported ? usd : undefined);
      await o.meter.record(day, inputTokens + cacheReadTokens + cacheWriteTokens + outputTokens);
      o.log(JSON.stringify({
        fn: "front",
        event: "model_call",
        draft: o.draftId,
        model: input.modelId,
        promptSha256: sha256(JSON.stringify({ system: input.system, messages: input.messages })),
        replySha256: sha256(reply),
        inputTokens,
        outputTokens,
        cacheReadTokens,
        cacheWriteTokens,
        costUsd: usd,
        stopReason,
        ...(error === undefined ? {} : { error }),
      }));
    }
  };
}
