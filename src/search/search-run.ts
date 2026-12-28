// J-212 (ADR-0052 point 4): one search, held to the run's limits and to the project's month. Tests: tests/J-212.
import { CapReached, type Model, type RunCaps } from "../run/run.ts";
import { meteredCall } from "../product-owner/propose-run.ts";
import type { RunUsage } from "../store/graph-store.ts";
import type { Fault } from "./fault.ts";
import type { searchPlaces } from "./places.ts";
import { searchVariants, type SearchReport } from "./variant-search.ts";

export async function runSearch(o: { fault: Fault; places: ReturnType<typeof searchPlaces>; model: Model; caps: RunCaps; now: () => Date }):
  Promise<({ ok: true; report: SearchReport } | { ok: false; reason: string; detail: string }) & { usage: RunUsage }> {
  const meter = meteredCall(o.model, o.caps, o.now);
  try {
    const r = await searchVariants({ ...o.fault, places: await o.places.places(), grep: o.places.grep, around: o.places.around, call: meter.call });
    return { ...r, usage: { ...meter.usage } };
  } catch (e) {
    if (e instanceof CapReached) return { ok: false, reason: "cap_reached", detail: e.why, usage: { ...meter.usage } };
    throw e;
  }
}
