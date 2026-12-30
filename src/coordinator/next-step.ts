// J-193 (ADR-0053): what one project needs next, decided by code from its records and its main: an outcome planned, its
// jobs reviewed, what the review challenged revised, a job built, or a fault searched for. Nothing here calls a model or
// writes. What waits for the owner is never started. Tests: tests/J-193.
import { oneTestFindings } from "../proof/one-test.ts";
import type { FollowUpDecision } from "../console/answer.ts";
import { PRODUCT_CHECKS } from "../build-job/product-jobs.ts";
import { alreadyProposed } from "../product-owner/propose-run.ts";
import { openCriteriaChallenges } from "../product-owner/revise.ts";
import { prdPathFor } from "../reviewer/review-run.ts";
import { prdJobs } from "../reviewer/reviewer.ts";
import { HOLDS, REVIEW_RECORD, SEND_BACK_RECORD, reviewHolds } from "../reviewer/rounds.ts";
import { doneWhenOf } from "../planning/prd.ts";
import { mapProblem } from "../outcomes/map.ts";
import { promisesProblem, startOf } from "../outcomes/promises.ts";
import { nextFault } from "../search/fault.ts";
import { agentWork } from "../store/agent-work.ts";
import { deliveredJobIds } from "../store/deliveries.ts";
import { firstVersions } from "../store/first-versions.ts";
import type { GraphStore } from "../store/graph-store.ts";
import { frontierJobs } from "./frontier.ts";
import { stalledSteps, type StepKind } from "./stalled.ts";

export interface Step { step: StepKind; outcome?: string }
export interface ProjectState {
  product: string;
  /** The project's approved outcomes, oldest first. */
  outcomes: readonly string[];
  /** An approved outcome as it is now, and when it last changed (J-234). */
  approved?(outcome: string): { text: string; at: string } | undefined;
  /** graph.md on the project's main, and its PRDs. Undefined until its first outcome is planned. */
  graph: string | undefined;
  prd(path: string): string | undefined;
  store: GraphStore;
  /** Whether a job's tests are on the project's main. */
  tested(job: string): Promise<boolean>;
  decided: readonly FollowUpDecision[];
  /** J-247: an outcome says what it promises before it is planned. */
  promised?: boolean;
  now: Date;
}

/** How many jobs of one project are built at the same time (ADR-0054 point 2). */
export const JOBS_AT_ONCE = 3;

/**
 * J-220: the jobs a build step builds. A job with its tests on main and no code, or one that was delivered and whose work no
 * longer holds, makes main fail, and every other job's code with it, so it is built alone.
 */
export async function jobsToBuild(p: Pick<ProjectState, "store" | "tested" | "now">): Promise<string[]> {
  const ready = await frontierJobs(p.store, PRODUCT_CHECKS, p.now);
  const delivered = new Set(await deliveredJobIds(p.store, PRODUCT_CHECKS));
  for (const j of ready) if (delivered.has(j) || await p.tested(j)) return [j];
  return ready.slice(0, JOBS_AT_ONCE);
}

/** The next step, or why there is none. */
export async function nextStep(p: ProjectState): Promise<Step | { none: string }> {
  const stalled = new Map((await stalledSteps(p.store)).map((s) => [s.step, s.runs.length]));
  const go = (step: StepKind, outcome?: string): Step | { none: string } => stalled.has(step)
    ? { none: `${step} ran ${stalled.get(step)} times and recorded nothing, so it waits for the owner` } : { step, ...(outcome === undefined ? {} : { outcome }) };

  // J-249 (ADR-0058): the version the owner liked is kept, so nothing is planned or built before the gate has taken it.
  const liked = p.promised === true ? p.outcomes.find((o) => { const t = p.approved?.(o)?.text; return t !== undefined && startOf(t) === "liked"; }) : undefined;
  if (liked !== undefined && (await firstVersions(p.store)).length === 0) return { none: `${liked} starts from the version its owner liked, which waits to be taken as the first version (the First version workflow)` };

  const works = await agentWork(p.store);
  const nodes = await p.store.listNodes({ graph: "exploration" });
  const last = (times: (string | undefined)[]) => times.filter((t) => t !== undefined).sort().at(-1) ?? "";
  for (const outcome of p.outcomes) {
    const path = p.graph === undefined ? undefined : prdPathFor(p.graph, outcome);
    const text = path === undefined ? undefined : p.prd(path);
    if (text === undefined) continue;
    const jobs = prdJobs(text).map((j) => j.id);
    const tested = new Set<string>();
    for (const j of jobs) if (await p.tested(j)) tested.add(j);
    const { held } = await reviewHolds(p.store, jobs, tested);
    const free = jobs.filter((j) => !held.has(j));
    // J-234: an outcome changed after its plan was made is read again beside it, once.
    const approved = p.approved?.(outcome);
    const edited = approved !== undefined && doneWhenOf(approved.text).join("\n") !== doneWhenOf(text).join("\n") ? approved.at : undefined;
    // J-236: a job's last revision is made even when it was revised since, until its challenges are settled.
    if (jobs.some((j) => held.get(j) === HOLDS.lastRevision)) return go("revise", outcome);
    if (free.length === 0) continue;
    const changed = (j: string) => last([
      edited,
      ...works.filter((w) => w.jobs.includes(j) && (w.role === "product-owner" || w.role === "reviser")).map((w) => w.at),
      ...nodes.filter((n) => n.kind === SEND_BACK_RECORD && n.payload?.["jobId"] === j).map((n) => String(n.payload!["at"])),
    ]);
    const revised = (j: string) => last(works.filter((w) => w.role === "reviser" && w.jobs.includes(j)).map((w) => w.at));
    const reviewed = (j: string) => last([
      ...works.filter((w) => w.role === "reviewer" && w.jobs.includes(j)).map((w) => w.at),
      ...nodes.filter((n) => n.kind === REVIEW_RECORD && (n.payload?.["jobs"] as unknown[] | undefined)?.includes(j)).map((n) => String(n.payload!["at"])),
    ]);
    // A challenge that no revision has followed is revised first; then what changed since it was last read is read again.
    const raised = new Map(nodes.map((n) => [n.id, String(n.payload?.["at"] ?? "")]));
    const open = (await openCriteriaChallenges(p.store, free)).filter((c) => revised(c.job) <= raised.get(c.id)!);
    if (open.length > 0) return go("revise", outcome);
    if (free.some((j) => reviewed(j) === "" || reviewed(j) < changed(j))) return go("review", outcome);
  }

  if (p.graph !== undefined) {
    const ready = await frontierJobs(p.store, PRODUCT_CHECKS, p.now);
    // Tests that are on main before their code fail there, and fail every other job's code with them. So a job left like that
    // waits for the owner with all the rest, and no other job's attempts are spent on it.
    const delivered = new Set(await deliveredJobIds(p.store, PRODUCT_CHECKS));
    for (const j of await p.store.listNodes({ graph: "prd", kind: "job" })) {
      if (j.payload?.["history"] === true || delivered.has(j.id) || ready.includes(j.id) || !(await p.tested(j.id))) continue;
      return { none: `${j.id} has its tests on main and no code, and waits for the owner; nothing else can pass until it is built` };
    }
    // J-224: the gate merges no code while a criterion has two tests, and no code can mend that. Pong paid for three builds so.
    const twice = ready.length > 0 ? await oneTestFindings(p.store) : [];
    if (twice.length > 0) return { none: `no code can merge until the tests are mended, which waits for the owner: ${twice.join("; ").slice(0, 600)}` };
    if (ready.length > 0) return go("build");
  }
  // An outcome the owner went past, by having a later one planned, is not planned any more.
  const planned = p.outcomes.map((o) => alreadyProposed(p.graph, o));
  const waiting = p.outcomes.slice(planned.lastIndexOf(true) + 1)[0];
  if (waiting !== undefined) {
    const text = p.approved?.(waiting)?.text, why = text === undefined ? undefined : mapProblem(waiting, text);
    if (why !== undefined) return { none: `${waiting} is not planned until its map is settled (ADR-0058): ${why}` };
    const unpromised = text === undefined || p.promised !== true ? undefined : promisesProblem(waiting, text);
    return unpromised === undefined ? go("plan", waiting) : { none: `${waiting} is not planned until its promises are clear (ADR-0058): ${unpromised}` };
  }
  if (await nextFault(p.store, { product: p.product, decided: p.decided }) !== undefined) return go("search");
  return { none: "nothing is left to do, or what is left waits for the owner" };
}
