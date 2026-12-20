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
const DISMISSAL_RECORD = "design-finding-dismissal";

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
export async function recordDesignReview(store: GraphStore, r: { job: string; runLink: string; findings: readonly { what: string; why: string }[]; at: Date }): Promise<string[]> {
  if (!JOB_ID.test(r.job)) throw new Error(`${JSON.stringify(r.job)} is not a job ID`);
  const job = await store.getNode(r.job);
  if (job?.graph !== "prd" || job.kind !== "job") throw new Error(`${r.job} is not a job in the product's graph`);
  if (!RUN_LINK.test(r.runLink)) throw new Error("the run is not a GitHub Actions run link");
  for (const f of r.findings) if (!oneLine(f.what) || !oneLine(f.why)) throw new Error(`a finding is a what and a why, each one line of at most ${MAX_FIELD} characters`);
  const at = r.at.toISOString();
  await store.addNode({
    id: randomUUID(), graph: "exploration", kind: DESIGN_REVIEW_RECORD, title: `design review of ${r.job}`,
    payload: { jobId: r.job, runLink: r.runLink, findings: r.findings.length, at },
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

/** The design findings waiting for the owner, in the order recorded. */
export async function openDesignFindings(store: GraphStore): Promise<{ id: string; job: string; what: string; why: string; runLink: string }[]> {
  const out: { id: string; job: string; what: string; why: string; runLink: string }[] = [];
  for (const n of await store.listNodes({ graph: "exploration", kind: DESIGN_FINDING_RECORD })) {
    if (n.status !== "open") continue;
    const p = n.payload ?? {};
    out.push({ id: n.id, job: String(p["jobId"]), what: String(p["what"]), why: String(p["why"]), runLink: String(p["runLink"]) });
  }
  return out;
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
