// J-112 (ADR-0032 points 4 and 5; kit SPEC section 5, "Staleness", and E10): what the records say that no test
// re-runs goes stale by code, and work that rests on a job that stopped being proven is flagged.
// - A fact is stale when a file under its job's anchors changed on main after the commit it was observed at. A fact
//   whose commit, or whose changes since, cannot be told is stale: never a false current.
// - A design finding is observed at the commit its run was recorded at. One that others were merged into (J-110) is
//   current while any of them is: a newer review that says the same thing confirms it.
// - Only `human` evidence ages here: every other check type is re-recorded from main's runs (J-111).
// - A job is built on unproven work when it transitively requires a job that was once proven (every required check
//   type passed at some time) and is not now.
// Tests: tests/J-112.
import type { CheckType, Evidence, GraphStore } from "../store/graph-store.ts";
import { DESIGN_FINDING_RECORD } from "../store/design-findings.ts";
import { provenJobIds } from "./proven.ts";

/** The files changed on the product's main since a commit; undefined when that cannot be told. */
export type ChangedSince = (commit: string) => Promise<readonly string[] | undefined>;

/** An anchor ending in "/" is a folder, and holds what is under it; any other anchor is one file. */
export const underAnchors = (path: string, anchors: readonly string[]) =>
  anchors.some((a) => (a.endsWith("/") ? path.startsWith(a) : path === a));

/** Asks about each commit once. */
function once(changedSince: ChangedSince): ChangedSince {
  const asked = new Map<string, Promise<readonly string[] | undefined>>();
  return (commit) => {
    let p = asked.get(commit);
    if (p === undefined) asked.set(commit, (p = changedSince(commit)));
    return p;
  };
}

/** Whether a fact about these jobs, observed at this commit, is stale. */
async function staleFor(store: GraphStore, jobs: readonly string[], commit: string | undefined, changedSince: ChangedSince): Promise<boolean> {
  if (commit === undefined) return true;
  const files = await changedSince(commit);
  if (files === undefined) return true;
  for (const job of jobs) {
    const anchors = await store.listAnchors(job);
    if (files.some((f) => underAnchors(f, anchors))) return true;
  }
  return false;
}

/** The commit a job's tests were recorded at in a run, if any was. */
async function commitOfRun(store: GraphStore, job: string, runLink: string): Promise<string | undefined> {
  for (const e of await store.listEdges({ kind: "proves", dst: job })) {
    for (const ev of await store.listEvidence(e.src)) if (ev.runLink === runLink && ev.commit !== undefined) return ev.commit;
  }
  return undefined;
}

/** The IDs of the open design findings that are stale. */
export async function staleDesignFindings(store: GraphStore, changedSince: ChangedSince): Promise<Set<string>> {
  const changed = once(changedSince);
  const all = new Map((await store.listNodes({ graph: "exploration", kind: DESIGN_FINDING_RECORD })).map((n) => [n.id, n]));
  const own = new Map<string, Promise<boolean>>();
  const staleItself = (id: string): Promise<boolean> => {
    let p = own.get(id);
    if (p === undefined) {
      const payload = all.get(id)?.payload ?? {};
      const job = String(payload["jobId"]);
      const runLink = payload["runLink"];
      p = (async () => staleFor(store, [job], typeof runLink === "string" ? await commitOfRun(store, job, runLink) : undefined, changed))();
      own.set(id, p);
    }
    return p;
  };
  // It, and every finding merged into it, each once.
  const family = async (id: string, acc: Set<string>): Promise<Set<string>> => {
    if (acc.has(id) || !all.has(id)) return acc;
    acc.add(id);
    for (const e of await store.listEdges({ kind: "supersedes", src: id })) await family(e.dst, acc);
    return acc;
  };

  const out = new Set<string>();
  for (const [id, n] of all) {
    if (n.status !== "open") continue;
    let current = false;
    for (const member of await family(id, new Set())) if (!(await staleItself(member))) { current = true; break; }
    if (!current) out.add(id);
  }
  return out;
}

/** Whether a piece of evidence is stale, answered from the changes since each `human` run's commit, read first. */
export async function staleEvidence(store: GraphStore, changedSince: ChangedSince): Promise<(testNode: string, evidence: Evidence) => boolean> {
  const changed = once(changedSince);
  const stale = new Map<string, boolean>();
  const key = (testNode: string, commit: string) => `${testNode}\n${commit}`;
  for (const job of await store.listNodes({ graph: "prd", kind: "job" })) {
    for (const e of await store.listEdges({ kind: "proves", dst: job.id })) {
      for (const ev of await store.listEvidence(e.src)) {
        if (ev.checkType !== "human" || ev.commit === undefined || stale.has(key(e.src, ev.commit))) continue;
        const jobs = (await store.listEdges({ kind: "proves", src: e.src })).map((p) => p.dst);
        stale.set(key(e.src, ev.commit), await staleFor(store, jobs, ev.commit, changed));
      }
    }
  }
  return (testNode, ev) => ev.checkType === "human" && (ev.commit === undefined || (stale.get(key(testNode, ev.commit)) ?? true));
}

/** Each job built on unproven work, with the once-proven, now unproven jobs it rests on, sorted by ID. */
export async function builtOnUnproven(store: GraphStore, requiredChecks: readonly CheckType[], now: Date): Promise<Map<string, string[]>> {
  const jobs = (await store.listNodes({ graph: "prd", kind: "job" })).map((j) => j.id);
  const proven = new Set(await provenJobIds(store, requiredChecks, now));

  const fallen = new Set<string>();
  for (const job of jobs) {
    if (proven.has(job)) continue;
    const passed = new Set<CheckType>();
    for (const e of await store.listEdges({ kind: "proves", dst: job })) {
      for (const ev of await store.listEvidence(e.src)) if (ev.passed) passed.add(ev.checkType);
    }
    if (requiredChecks.every((c) => passed.has(c))) fallen.add(job);
  }

  const requires = new Map<string, string[]>();
  for (const job of jobs) requires.set(job, (await store.listEdges({ kind: "requires", src: job })).map((e) => e.dst));
  const out = new Map<string, string[]>();
  for (const job of jobs) {
    const seen = new Set<string>();
    const walk = (id: string) => {
      for (const r of requires.get(id) ?? []) {
        if (seen.has(r)) continue;
        seen.add(r);
        walk(r);
      }
    };
    walk(job);
    const under = [...seen].filter((r) => r !== job && fallen.has(r)).sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
    if (under.length > 0) out.set(job, under);
  }
  return out;
}
