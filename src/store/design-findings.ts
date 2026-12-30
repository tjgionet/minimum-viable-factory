// J-109 (ADR-0026): the design reviewer's records in a product's records. A design finding waits for the owner, who
// dismisses it with a reason or turns it into new work; it is an exploration node with no "challenges" edge, so it
// never makes a job unproven and never holds the frontier. A design review record names the job and the run whose
// screenshots it read, so a job is read again only when new evidence is recorded for it.
// Tests: tests/J-109/design-findings.test.ts.
import { randomUUID } from "node:crypto";
import type { CheckType, GraphStore } from "./graph-store.ts";
import { provenJobIds } from "../proof/proven.ts";

export const DESIGN_FINDING_RECORD = "design-finding";
export const DESIGN_REVIEW_RECORD = "design-review";
export const DISMISSAL_RECORD = "design-finding-dismissal";

export const DESIGN_FINDING_REFUSALS = {
  notAFinding: "not_a_finding",
  notOpen: "not_open",
  notOwner: "not_owner",
  noReason: "no_reason",
} as const;
export type DesignFindingRefusal = (typeof DESIGN_FINDING_REFUSALS)[keyof typeof DESIGN_FINDING_REFUSALS];

const JOB_ID = /^J-[0-9]{1,6}$/;
const RUN_LINK = /^https:\/\/github\.com\/[A-Za-z0-9-]+\/[A-Za-z0-9._-]+\/actions\/runs\/[0-9]+(\/job\/[0-9]+)?$/;
const MAX_FIELD = 500;
const MAX_REASON = 1000;
const oneLine = (v: unknown): v is string => typeof v === "string" && v.trim() !== "" && v.length <= MAX_FIELD && !/[\u0000-\u001f\u007f]/.test(v);
const str = (v: unknown): v is string => typeof v === "string" && v !== "";

/** The link of the latest passing integration run of a job's tests, if any. */
async function latestRun(store: GraphStore, job: string): Promise<string | undefined> {
  let best: { at: number; link: string } | undefined;
  for (const e of await store.listEdges({ kind: "proves", dst: job })) {
    for (const ev of await store.listEvidence(e.src)) {
      if (ev.checkType !== "integration" || !ev.passed || !str(ev.runLink)) continue;
      const at = ev.runAt.getTime();
      if (best === undefined || at > best.at) best = { at, link: ev.runLink };
    }
  }
  return best?.link;
}

/** The runs each job has been design-reviewed with. */
async function reviewedRuns(store: GraphStore): Promise<Set<string>> {
  const out = new Set<string>();
  for (const n of await store.listNodes({ graph: "exploration", kind: DESIGN_REVIEW_RECORD })) {
    const p = n.payload ?? {};
    if (str(p["jobId"]) && str(p["runLink"])) out.add(`${p["jobId"]} ${p["runLink"]}`);
  }
  return out;
}

/** Each proven job, with its latest passing integration run, that no design review has read with that run. */
export async function designReviewTargets(store: GraphStore, jobIds: readonly string[], requiredChecks: readonly CheckType[], now: Date):
  Promise<{ job: string; runLink: string }[]> {
  const proven = new Set(await provenJobIds(store, requiredChecks, now));
  const read = await reviewedRuns(store);
  const out: { job: string; runLink: string }[] = [];
  for (const job of jobIds) {
    if (!proven.has(job)) continue;
    const runLink = await latestRun(store, job);
    if (runLink !== undefined && !read.has(`${job} ${runLink}`)) out.push({ job, runLink });
  }
  return out;
}

/** Records one design review of a job and its findings; returns the findings' IDs. Throws on a bad record, writing nothing. */
export async function recordDesignReview(store: GraphStore, r: { job: string; runLink: string; findings: readonly { what: string; why: string }[]; at: Date; viewed?: readonly string[]; used?: readonly string[] }): Promise<string[]> {
  if (!JOB_ID.test(r.job)) throw new Error(`${JSON.stringify(r.job)} is not a job ID`);
  const job = await store.getNode(r.job);
  if (job?.graph !== "prd" || job.kind !== "job") throw new Error(`${r.job} is not a job in the product's graph`);
  if (!RUN_LINK.test(r.runLink)) throw new Error("the run is not a GitHub Actions run link");
  for (const f of r.findings) if (!oneLine(f.what) || !oneLine(f.why)) throw new Error(`a finding is a what and a why, each one line of at most ${MAX_FIELD} characters`);
  const at = r.at.toISOString();
  await store.addNode({
    id: randomUUID(), graph: "exploration", kind: DESIGN_REVIEW_RECORD, title: `design review of ${r.job}`,
    // J-121 (ADR-0038 point 7): the screenshots the reviewer looked at, and those its findings cite.
    payload: { jobId: r.job, runLink: r.runLink, findings: r.findings.length, at, ...(r.viewed === undefined ? {} : { viewed: [...r.viewed] }), ...(r.used === undefined ? {} : { used: [...r.used] }) },
  });
  const ids: string[] = [];
  for (const f of r.findings) {
    const id = randomUUID();
    await store.addNode({
      id, graph: "exploration", kind: DESIGN_FINDING_RECORD, title: `${r.job}: ${f.what}`.slice(0, 200), status: "open",
      payload: { jobId: r.job, what: f.what, why: f.why, runLink: r.runLink, at },
    });
    ids.push(id);
  }
  return ids;
}

/** The design findings waiting for the owner, in the order recorded, without the stale ones given (J-112). */
export async function openDesignFindings(store: GraphStore, o: { stale?: ReadonlySet<string> } = {}): Promise<{ id: string; job: string; jobs: string[]; what: string; why: string; runLink: string }[]> {
  const out: { id: string; job: string; jobs: string[]; what: string; why: string; runLink: string }[] = [];
  const all = await store.listNodes({ graph: "exploration", kind: DESIGN_FINDING_RECORD });
  const jobOf = new Map(all.map((n) => [n.id, String(n.payload?.["jobId"])]));
  // Its own job, then those of the findings merged into it (J-110), each once.
  const jobsOf = async (id: string, acc: string[]): Promise<string[]> => {
    const j = jobOf.get(id);
    if (j !== undefined && !acc.includes(j)) acc.push(j);
    for (const e of await store.listEdges({ kind: "supersedes", src: id })) if (jobOf.has(e.dst)) await jobsOf(e.dst, acc);
    return acc;
  };
  for (const n of all) {
    if (n.status !== "open" || o.stale?.has(n.id)) continue;
    const p = n.payload ?? {};
    out.push({ id: n.id, job: String(p["jobId"]), jobs: await jobsOf(n.id, []), what: String(p["what"]), why: String(p["why"]), runLink: String(p["runLink"]) });
  }
  return out;
}

/** The owner's dismissals of the product's design findings, oldest first: each finding's job, what, and the reason (J-121). */
export async function designDismissals(store: GraphStore): Promise<{ job: string; what: string; reason: string }[]> {
  const out: { job: string; what: string; reason: string; at: string }[] = [];
  for (const d of await store.listNodes({ graph: "exploration", kind: DISMISSAL_RECORD })) {
    const p = d.payload as { findingId?: unknown; reason?: unknown; at?: unknown } | undefined;
    const f = typeof p?.findingId === "string" ? await store.getNode(p.findingId) : undefined;
    if (f?.kind !== DESIGN_FINDING_RECORD || typeof p?.reason !== "string") continue;
    out.push({ job: String(f.payload?.["jobId"]), what: String(f.payload?.["what"]), reason: p.reason, at: typeof p.at === "string" ? p.at : "" });
  }
  return out.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0)).map(({ job, what, reason }) => ({ job, what, reason }));
}

/** The owner dismisses one open design finding, with a reason. */
export async function dismissDesignFinding(store: GraphStore, id: string, d: { by: string; reason: string; at: Date }, ctx: { owner: string }):
  Promise<{ ok: true } | { ok: false; reason: DesignFindingRefusal; detail: string }> {
  const node = await store.getNode(id);
  if (node?.kind !== DESIGN_FINDING_RECORD) return { ok: false, reason: DESIGN_FINDING_REFUSALS.notAFinding, detail: `${id} is not a design finding` };
  if (node.status !== "open") return { ok: false, reason: DESIGN_FINDING_REFUSALS.notOpen, detail: `${id} is not open` };
  if (ctx.owner.trim() === "" || d.by.trim().toLowerCase() !== ctx.owner.trim().toLowerCase()) {
    return { ok: false, reason: DESIGN_FINDING_REFUSALS.notOwner, detail: "only the owner can dismiss a design finding" };
  }
  if (d.reason.trim() === "" || d.reason.length > MAX_REASON) return { ok: false, reason: DESIGN_FINDING_REFUSALS.noReason, detail: `a dismissal needs a reason of at most ${MAX_REASON} characters` };
  const rid = randomUUID();
  await store.addNode({ id: rid, graph: "exploration", kind: DISMISSAL_RECORD, title: `dismissal of ${id}`, payload: { findingId: id, by: d.by, reason: d.reason, at: d.at.toISOString() } });
  await store.addEdge({ src: rid, dst: id, kind: "supersedes" });
  await store.setStatus(id, "superseded");
  return { ok: true };
}

// ---- merging (J-110, ADR-0030; kit SPEC section 5, "Duplicates") ----

export const DESIGN_MERGE_RECORD = "design-finding-merge";
export const DESIGN_MERGE_REFUSALS = { badGroup: "bad_group" } as const;

/** A finding's text for comparing: lower case, every run of characters that are not letters or digits one space. */
export function normalizeFinding(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

/** The open design findings, in the order recorded. */
async function openFindingIds(store: GraphStore): Promise<string[]> {
  return (await store.listNodes({ graph: "exploration", kind: DESIGN_FINDING_RECORD })).filter((n) => n.status === "open").map((n) => n.id);
}

/** Keeps the earliest of each group and links the others to it with `supersedes`. Groups must already be checked. */
async function merge(store: GraphStore, groups: readonly string[][], by: "code" | "reporter", at: Date): Promise<{ kept: string; merged: string[] }[]> {
  const order = await openFindingIds(store);
  const out: { kept: string; merged: string[] }[] = [];
  for (const g of groups) {
    const sorted = [...g].sort((a, b) => order.indexOf(a) - order.indexOf(b));
    const [kept, ...merged] = sorted as [string, ...string[]];
    await store.addNode({
      id: randomUUID(), graph: "exploration", kind: DESIGN_MERGE_RECORD, title: `merge into ${kept}`,
      payload: { kept, merged, by, at: at.toISOString() },
    });
    for (const m of merged) {
      await store.addEdge({ src: kept, dst: m, kind: "supersedes" });
      await store.setStatus(m, "superseded");
    }
    out.push({ kept, merged });
  }
  return out;
}

/** Code's merge: open findings whose `what` is the same once normalized, leaving out those in o.skip. */
export async function mergeExactDuplicates(store: GraphStore, at: Date, o: { skip?: ReadonlySet<string> } = {}): Promise<{ kept: string; merged: string[] }[]> {
  const byText = new Map<string, string[]>();
  for (const n of await store.listNodes({ graph: "exploration", kind: DESIGN_FINDING_RECORD })) {
    if (n.status !== "open" || o.skip?.has(n.id)) continue;
    const key = normalizeFinding(String(n.payload?.["what"] ?? ""));
    byText.set(key, [...(byText.get(key) ?? []), n.id]);
  }
  return merge(store, [...byText.values()].filter((g) => g.length > 1), "code", at);
}

/** The reporter's merge: each group checked by code first; one bad group refuses them all, and nothing is written. */
export async function mergeDesignFindings(store: GraphStore, groups: readonly (readonly string[])[], at: Date):
  Promise<{ ok: true; merges: { kept: string; merged: string[] }[] } | { ok: false; reason: (typeof DESIGN_MERGE_REFUSALS)["badGroup"]; detail: string }> {
  const open = new Set(await openFindingIds(store));
  const seen = new Set<string>();
  const bad = (detail: string) => ({ ok: false as const, reason: DESIGN_MERGE_REFUSALS.badGroup, detail });
  for (const g of groups) {
    if (g.length < 2) return bad("a group has fewer than two findings");
    for (const id of g) {
      if (!open.has(id)) return bad(`${id} is not an open design finding of this product`);
      if (seen.has(id)) return bad(`${id} is named twice`);
      seen.add(id);
    }
  }
  return { ok: true, merges: await merge(store, groups.map((g) => [...g]), "reporter", at) };
}
