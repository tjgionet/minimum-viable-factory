// J-258 (kit WO3, WO4, WO6, and E4's fact reuse; MEASURING.md): whether what was proven holds, whether an agent's "done" can be
// trusted, what it takes of the owner, and whether jobs use what earlier ones learned. All from a product's records, over one
// period. With nothing to divide by there is no value, never a zero. Human minutes are not recorded and not guessed: the
// owner's answers are counted instead. The console carries this file. Tests: tests/J-258.
import type { CheckType, GraphStore } from "../store/graph-store.ts";
import { replacedCriteria } from "../planning/criteria.ts";
import { pursuedCriteria } from "../store/challenges.ts";
import { DELIVERY } from "../store/deliveries.ts";
import { provenJobIds } from "../proof/proven.ts";
import { ADVICE_RECORD, REFUSED_ATTEMPT } from "../store/attempts.ts";
import { DISMISSAL_RECORD } from "../store/design-findings.ts";
import { REGRESSION_FINDING } from "../store/regressions.ts";
import { deliveryMeasures, jobDeliveredAt, jobsCreatedAt, type DeliveryMeasures } from "./deliveries.ts";

export const PERIOD_DAYS = 30;
/** What the owner's answers are recorded as. A yes to a replaced rule has no time of its own, so it is not among them. */
const ANSWERS: readonly string[] = ["send-back", ADVICE_RECORD, "challenge-dismissal", DISMISSAL_RECORD];

export interface TrustMeasures {
  /** WO3: what was proven and broke, and that for each 100 delivered jobs. */
  broke: number;
  brokePer100: number | null;
  /** WO4: tries an agent handed over as done, those that merged and whose job is proven, and their share. */
  handedOver: number;
  held: number;
  claimAccuracy: number | null;
  /** WO6, as far as it is known: the owner's answers, and for each delivered job. */
  answers: number;
  answersPerDelivered: number | null;
  /** E4: the share of delivered jobs that relied on what an earlier job learned. */
  factReuse: number | null;
}
export interface ProductMeasures extends DeliveryMeasures, TrustMeasures { from: string; to: string }

const share = (a: number, b: number, places: number, times = 1) => (b === 0 ? null : Math.round((a / b) * times * 10 ** places) / 10 ** places);

export async function trustMeasures(store: GraphStore, requiredChecks: readonly CheckType[], start: Date, end: Date): Promise<TrustMeasures> {
  const within = (at: unknown) => { const t = Date.parse(String(at)); return t >= start.getTime() && t < end.getTime(); };
  const nodes = await store.listNodes({ graph: "exploration" });
  const delivered = [...await jobDeliveredAt(store, requiredChecks)].filter(([, at]) => within(at.toISOString())).map(([job]) => job);

  // A finding has no time of its own: it is that of the run that found it. One whose run is not in the records counts.
  let broke = 0;
  for (const n of nodes.filter((x) => x.kind === REGRESSION_FINDING)) {
    let at: Date | undefined;
    for (const e of await store.listEdges({ kind: "proves", dst: String(n.payload?.["job"]) })) for (const ev of await store.listEvidence(e.src)) if (ev.runLink === n.payload?.["runLink"]) at = ev.runAt;
    if (at === undefined || within(at.toISOString())) broke++;
  }

  const proven = new Set(await provenJobIds(store, requiredChecks, end));
  const finals = nodes.filter((n) => n.kind === DELIVERY && n.payload?.["final"] === true), told = new Set(finals.map((n) => String(n.payload!["job"])));
  // Jobs merged before deliveries were recorded count once, and so does a first version: it was handed over as done too.
  const merged = [...finals.filter((n) => within(n.payload!["mergedAt"])).map((n) => String(n.payload!["job"])), ...delivered.filter((j) => !told.has(j))];
  const refused = nodes.filter((n) => n.kind === REFUSED_ATTEMPT && n.payload?.["stage"] !== "tests" && within(n.payload?.["at"]));
  // The kit leaves out a job with no live criterion: every rule it was built for has been replaced since.
  const replaced = await replacedCriteria(store as never), counted: string[] = [];
  for (const j of merged) { const rules = await pursuedCriteria(store, j); if (rules.length === 0 || rules.some((c) => !replaced.has(c))) counted.push(j); }
  const handedOver = counted.length + refused.length, held = counted.filter((j) => proven.has(j)).length;

  const answers = nodes.filter((n) => ANSWERS.includes(n.kind) && within(n.payload?.["at"])).length;
  let used = 0;
  for (const job of delivered) if ((await store.listEdges({ kind: "uses", src: job })).length > 0) used++;
  return {
    broke, brokePer100: share(broke, delivered.length, 1, 100), handedOver, held, claimAccuracy: share(held, handedOver, 3),
    answers, answersPerDelivered: share(answers, delivered.length, 1), factReuse: share(used, delivered.length, 3),
  };
}

/** Every measure of one product over the 30 days before now. */
export async function measuresNow(store: GraphStore, requiredChecks: readonly CheckType[], now: Date): Promise<ProductMeasures> {
  const start = new Date(now.getTime() - PERIOD_DAYS * 86_400_000);
  return { from: start.toISOString(), to: now.toISOString(), ...await deliveryMeasures(store, requiredChecks, start, now, await jobsCreatedAt(store)), ...await trustMeasures(store, requiredChecks, start, now) };
}

const none = "no value yet";
const percent = (x: number | null) => (x === null ? none : `${Math.round(x * 100)}%`);
/** Each measure in plain words, with its value and what it rests on. */
export function measureLines(m: ProductMeasures): { id: string; name: string; value: string }[] {
  const of = `${m.delivered} job${m.delivered === 1 ? "" : "s"} delivered`;
  return [
    { id: "WO1", name: "From planned to delivered, in the middle", value: m.leadTimeHours === null ? none : `${m.leadTimeHours} hours` },
    { id: "WO2", name: "Delivered each week", value: `${m.perWeek} (${of})` },
    { id: "WO3", name: "Broke after it was proven, for each 100 delivered", value: m.brokePer100 === null ? none : `${m.brokePer100} (${m.broke} of ${of})` },
    { id: "WO4", name: "Work handed over as done that merged and is proven", value: m.claimAccuracy === null ? none : `${percent(m.claimAccuracy)} (${m.held} of ${m.handedOver})` },
    { id: "WO5", name: "Cost of each delivered job", value: m.costPerDelivered === null ? none : `$${m.costPerDelivered.toFixed(2)}` },
    { id: "WO6", name: "Your answers for each delivered job (your minutes are not measured)", value: m.answersPerDelivered === null ? none : `${m.answersPerDelivered} (${m.answers} answers)` },
    { id: "E4", name: "Delivered jobs that used what an earlier job learned", value: percent(m.factReuse) },
  ];
}
