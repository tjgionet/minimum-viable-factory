// J-136 (ADR-0045 points 1, 3 and 4; kit 0.13.0 section 7, a port of proven_criterion_ids, source_status and
// met_outcome_ids): the criterion is what is proven; lines and outcomes are computed from proven criteria. Jobs are,
// in src/proof/proven.ts provenJobIds. Code decides; no status field is read as proof. Tests: tests/J-136.
import type { CheckType, Evidence, GraphStore } from "../store/graph-store.ts";
import { replacedCriteria } from "../planning/criteria.ts";

export type LineStatus = "met" | "unmet" | "replaced" | "unserved";

const OUTCOME_LINE = "outcome-line";

/** The latest run of each check type of a test file, a failing one winning a tie; stale evidence left out. */
function latestByType(evidence: readonly Evidence[], stale: (ev: Evidence) => boolean): Map<CheckType, Evidence> {
  const out = new Map<CheckType, Evidence>();
  for (const ev of evidence) {
    if (stale(ev)) continue;
    const seen = out.get(ev.checkType);
    if (!seen || ev.runAt.getTime() > seen.runAt.getTime() || (ev.runAt.getTime() === seen.runAt.getTime() && !ev.passed)) out.set(ev.checkType, ev);
  }
  return out;
}

/**
 * The live criteria proven under the required check types: for each check type, at least one test proving the
 * criterion passed at its latest run and none failed; for the integration check, a record's per-test results count for
 * the criteria its tests name (J-134); no open challenge on the criterion. A test proves a criterion by a "proves"
 * edge, or by its latest integration record naming it; a superseded test proves nothing.
 */
export async function provenCriterionIds(store: GraphStore, requiredChecks: readonly CheckType[], now: Date,
  o: { stale?: (testNode: string, evidence: Evidence) => boolean } = {}): Promise<string[]> {
  // J-137 (ADR-0047 point 5): a criterion that inherits an unmet or unserved mandate is not proven; a mandate that is
  // guidance only, or not yet checked on this product, holds nothing back.
  const tested = await testedCriterionIds(store, requiredChecks, o);
  const status = await mandateStatus(store, now);
  const out: string[] = [];
  for (const c of tested) {
    const blocked = (await store.listEdges({ kind: "inherits", src: c })).some((e) => status.get(e.dst) === "unmet" || status.get(e.dst) === "unserved");
    if (!blocked) out.push(c);
  }
  // J-150 (kit 0.16.0): a criterion holding earlier mandates is proven when every criterion of each, other than those
  // that themselves hold, is; a held mandate with no such criterion leaves it unproven.
  const base = new Set(out);
  const replaced = await replacedCriteria(store as never);
  for (const [holder, held] of await heldCriteria(store)) {
    if (replaced.has(holder) || base.has(holder)) continue;
    if ([...held.values()].every((cs) => cs.length > 0 && cs.every((c) => base.has(c)))) out.push(holder);
  }
  return out;
}

/** J-150: each criterion that holds mandates, with each held mandate's live criteria that hold nothing themselves. */
export async function heldCriteria(store: GraphStore): Promise<Map<string, Map<string, string[]>>> {
  const replaced = await replacedCriteria(store as never);
  const holds = await store.listEdges({ kind: "holds" });
  const holders = new Set(holds.map((e) => e.src));
  const out = new Map<string, Map<string, string[]>>();
  for (const h of holds) {
    const targets = new Set([h.dst, ...(await store.listEdges({ kind: "part_of", dst: h.dst })).map((e) => e.src)]);
    const cs = new Set<string>();
    for (const t of targets) {
      for (const e of await store.listEdges({ kind: "serves", dst: t })) {
        const n = await store.getNode(e.src);
        if (n?.kind === "criterion" && n.status !== "superseded" && !replaced.has(n.id) && !holders.has(n.id)) cs.add(n.id);
      }
    }
    (out.get(h.src) ?? out.set(h.src, new Map()).get(h.src)!).set(h.dst, [...cs]);
  }
  return out;
}

export type MandateStatus = "met" | "unmet" | "unserved" | "guidance" | "pending";

/** J-137: each enterprise mandate's status, from its criteria's latest static checks on this product. */
export async function mandateStatus(store: GraphStore, now: Date): Promise<Map<string, MandateStatus>> {
  void now;
  const tested = new Set(await testedCriterionIds(store, ["static"], {}));
  const out = new Map<string, MandateStatus>();
  for (const m of await store.listNodes({ graph: "enterprise", kind: "requirement" })) {
    const parts = (await store.listEdges({ kind: "serves", dst: m.id })).map((e) => e.src);
    const concepts = (await store.listEdges({ kind: "part_of", dst: m.id })).length;
    if (parts.length === 0) { out.set(m.id, concepts > 0 ? "guidance" : "unserved"); continue; }
    let checked = false;
    for (const c of parts) for (const e of await store.listEdges({ kind: "proves", dst: c })) if ((await store.listEvidence(e.src)).length > 0) checked = true;
    out.set(m.id, !checked ? "pending" : parts.every((c) => tested.has(c)) ? "met" : "unmet");
  }
  return out;
}

/** The live criteria whose tests are green under the required check types, with no open challenge (J-136). */
async function testedCriterionIds(store: GraphStore, requiredChecks: readonly CheckType[],
  o: { stale?: (testNode: string, evidence: Evidence) => boolean }): Promise<string[]> {
  if (requiredChecks.length === 0) throw new Error("no required check types: every criterion would be proven with no evidence");
  const replaced = await replacedCriteria(store as never);
  const latest = new Map<string, Map<CheckType, Evidence>>();
  const naming = new Map<string, Set<string>>();
  for (const t of await store.listNodes({ graph: "exploration", kind: "test" })) {
    if (t.status === "superseded") continue;
    const byType = latestByType(await store.listEvidence(t.id), (ev) => o.stale?.(t.id, ev) === true);
    latest.set(t.id, byType);
    for (const c of byType.get("integration")?.criteria ?? []) (naming.get(c) ?? naming.set(c, new Set()).get(c)!).add(t.id);
  }
  const proven: string[] = [];
  const criteria = [...await store.listNodes({ graph: "prd", kind: "criterion" }), ...await store.listNodes({ graph: "enterprise", kind: "criterion" }), ...await store.listNodes({ graph: "adr", kind: "criterion" })];
  for (const c of criteria) {
    if (replaced.has(c.id) || c.status === "superseded") continue;
    let challenged = false;
    for (const ch of await store.listEdges({ kind: "challenges", dst: c.id })) if ((await store.getNode(ch.src))?.status === "open") challenged = true;
    if (challenged) continue;
    const tests = new Set(naming.get(c.id) ?? []);
    for (const e of await store.listEdges({ kind: "proves", dst: c.id })) if (latest.has(e.src)) tests.add(e.src);
    if (tests.size === 0) continue;
    let ok = true;
    for (const check of requiredChecks) {
      const results: boolean[] = [];
      for (const t of tests) {
        const ev = latest.get(t)!.get(check);
        if (!ev) continue;
        if (check === "integration" && ev.tests !== undefined) results.push(...ev.tests.filter((x) => x.criteria.includes(c.id)).map((x) => x.passed));
        else results.push(ev.passed);
      }
      if (!results.includes(true) || results.includes(false)) { ok = false; break; }
    }
    if (ok) proven.push(c.id);
  }
  return proven;
}

/** Every outcome line's status, in line order, from the criteria serving it ("serves" edges, J-135). */
export async function sourceStatus(store: GraphStore, requiredChecks: readonly CheckType[], now: Date): Promise<Map<string, LineStatus>> {
  const proven = new Set(await provenCriterionIds(store, requiredChecks, now));
  const replaced = await replacedCriteria(store as never);
  const out = new Map<string, LineStatus>();
  const lines = (await store.listNodes({ graph: "prd", kind: OUTCOME_LINE })).map((l) => l.id).sort(byLine);
  for (const l of lines) {
    const serving = [...new Set((await store.listEdges({ kind: "serves", dst: l })).map((e) => e.src))];
    const live = serving.filter((c) => !replaced.has(c));
    out.set(l, serving.length === 0 ? "unserved" : live.length === 0 ? "replaced" : live.every((c) => proven.has(c)) ? "met" : "unmet");
  }
  return out;
}

/** Outcomes with at least one line, every line met or replaced. */
export async function metOutcomeIds(store: GraphStore, requiredChecks: readonly CheckType[], now: Date): Promise<string[]> {
  const status = await sourceStatus(store, requiredChecks, now);
  const out: string[] = [];
  for (const o of await store.listNodes({ graph: "prd", kind: "outcome" })) {
    const lines = (await store.listEdges({ kind: "part_of", dst: o.id })).map((e) => e.src).filter((l) => status.has(l));
    if (lines.length > 0 && lines.every((l) => status.get(l) === "met" || status.get(l) === "replaced")) out.push(o.id);
  }
  return out.sort();
}

function byLine(a: string, b: string): number {
  const [pa, na] = a.split("#"), [pb, nb] = b.split("#");
  return pa! < pb! ? -1 : pa! > pb! ? 1 : Number(na) - Number(nb);
}
